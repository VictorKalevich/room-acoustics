// Небольшая заглушка IndexedDB для unit-тестов хранилища (029): тесты идут в среде node, где IndexedDB нет.
// Повторяет только то, чем пользуется src/state/storage.ts: open с версией и onupgradeneeded, хранилища с keyPath и без,
// get / put / getAll / delete, события success / error / blocked, versionchange и close у соединения, complete и abort
// у транзакции (ошибка запроса отменяет транзакцию, отменённая запись не остаётся в хранилище).
// События приходят асинхронно, как в браузере. Значения копируются (structuredClone), как при записи в базу.

type Handler = ((ev: unknown) => void) | null;
const later = (fn: () => void) => setTimeout(fn, 0);

export class FakeRequest<T = unknown> {
  result = undefined as T;
  error: unknown = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  succeed(v: T) { this.result = v; later(() => this.onsuccess?.({ target: this })); }
  fail(e: unknown) { this.error = e; later(() => this.onerror?.({ target: this })); }
}

export class FakeOpenRequest extends FakeRequest<FakeDB> {
  onupgradeneeded: Handler = null;
  onblocked: Handler = null;
}

interface Store { keyPath?: string; data: Map<unknown, unknown> }

/** Транзакция одного запроса: complete после его успеха, abort после ошибки запроса или при фиксации. */
class FakeTransaction {
  oncomplete: Handler = null;
  onabort: Handler = null;
  error: unknown = null;
  constructor(private server: FakeIndexedDB, private store: Store) {}
  objectStore() { return new FakeStore(this.server, this.store, this); }
  finish(failure: unknown, rollback: () => void) {
    later(() => {
      if (!failure && this.server.failCommits > 0) {
        this.server.failCommits--;
        failure = new DOMException('проверка: запись не зафиксирована', 'QuotaExceededError');
      }
      if (!failure) { this.oncomplete?.({ target: this }); return; }
      rollback();
      this.error = failure;
      this.onabort?.({ target: this });
    });
  }
}

class FakeStore {
  constructor(private server: FakeIndexedDB, private store: Store, private t: FakeTransaction) {}
  private run<T>(fn: () => T): FakeRequest<T> {
    const req = new FakeRequest<T>();
    const before = new Map(this.store.data);
    const rollback = () => { this.store.data = before; };
    if (this.server.failRequests > 0) {
      this.server.failRequests--;
      const e = new DOMException('проверка: запрос не выполнен', 'UnknownError');
      req.fail(e);
      this.t.finish(e, rollback);
    } else {
      req.succeed(fn());
      this.t.finish(null, rollback);
    }
    return req;
  }
  get(key: unknown) { return this.run(() => structuredClone(this.store.data.get(key))); }
  getAll() { return this.run(() => [...this.store.data.values()].map((v) => structuredClone(v))); }
  put(value: unknown, key?: unknown) {
    return this.run(() => {
      const k = this.store.keyPath ? (value as Record<string, unknown>)[this.store.keyPath] : key;
      this.store.data.set(k, structuredClone(value));
      return k;
    });
  }
  delete(key: unknown) { return this.run(() => { this.store.data.delete(key); return undefined; }); }
}

export class FakeDB {
  closed = false;
  onversionchange: Handler = null;
  onclose: Handler = null;
  constructor(private server: FakeIndexedDB) {}
  get objectStoreNames() { return { contains: (n: string) => this.server.stores.has(n) }; }
  createObjectStore(name: string, opts?: { keyPath?: string }) { this.server.stores.set(name, { keyPath: opts?.keyPath, data: new Map() }); }
  transaction(name: string) {
    if (this.closed) { this.server.closedTransactions++; throw new DOMException('соединение закрыто', 'InvalidStateError'); }
    const store = this.server.stores.get(name);
    if (!store) throw new DOMException(`нет хранилища ${name}`, 'NotFoundError');
    this.server.transactions++;
    return new FakeTransaction(this.server, store);
  }
  close() { this.closed = true; this.server.connections.delete(this); }
}

export class FakeIndexedDB {
  stores = new Map<string, Store>();
  version = 0;
  /** Открытые соединения (не закрытые ни приложением, ни «браузером»). */
  connections = new Set<FakeDB>();
  /** Сколько раз вызывали open и сколько транзакций начали. */
  opens = 0;
  transactions = 0;
  /** Сколько раз пытались начать транзакцию на уже закрытом соединении. */
  closedTransactions = 0;
  /** Столько следующих открытий завершится ошибкой. */
  failOpens = 0;
  /** Столько следующих открытий сначала получат blocked, а успех придёт позже. */
  blockOpens = 0;
  /** Столько следующих запросов (get, put…) завершится ошибкой. */
  failRequests = 0;
  /** Столько следующих транзакций с успешным запросом не зафиксируется (как при нехватке места): abort, запись отменена. */
  failCommits = 0;

  open(_name: string, version = 1) {
    this.opens++;
    const req = new FakeOpenRequest();
    if (this.failOpens > 0) {
      this.failOpens--;
      req.fail(new DOMException('проверка: хранилище не открылось', 'UnknownError'));
      return req;
    }
    const blocked = this.blockOpens > 0;
    if (blocked) this.blockOpens--;
    later(() => {
      if (blocked) req.onblocked?.({ target: req });
      later(() => {
        const db = new FakeDB(this);
        req.result = db;
        if (version > this.version) {
          this.version = version;
          req.onupgradeneeded?.({ target: req });
        }
        this.connections.add(db);
        req.onsuccess?.({ target: req });
      });
    });
    return req;
  }

  /** Удаление базы или смена её версии из другой вкладки: versionchange открытым соединениям; blocked, если кто-то не закрылся. */
  versionChange(): 'done' | 'blocked' {
    for (const db of this.connections) db.onversionchange?.({ target: db });
    return this.connections.size ? 'blocked' : 'done';
  }

  /** Браузер закрыл соединения сам (как Safari после возврата из фона): с событием close или молча. */
  dropConnections(notify: boolean) {
    for (const db of this.connections) {
      db.closed = true;
      this.connections.delete(db);
      if (notify) db.onclose?.({ target: db });
    }
  }

  /** Значение из хранилища напрямую, минуя приложение. */
  peek(store: string, key: unknown): any { return structuredClone(this.stores.get(store)?.data.get(key)); }
  /** Записать значение напрямую, минуя приложение (до запуска). */
  seed(store: string, key: unknown, value: unknown) {
    if (!this.stores.has(store)) this.stores.set(store, { data: new Map() });
    this.stores.get(store)!.data.set(key, structuredClone(value));
  }
}

/** localStorage в памяти. */
export class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
