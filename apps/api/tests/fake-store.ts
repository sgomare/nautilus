// ==============================================================================
// In-memory fakes for Firestore / Auth / Storage used by the test suite.
// Implements only the subset of the Firebase Admin SDK surface that the API
// uses. Registered globally via vitest setupFiles (tests/setup.ts).
// ==============================================================================

import { randomUUID } from 'node:crypto';

export type DocData = Record<string, unknown>;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null));

// ---------------------------------------------------------------------------
// Firestore fake
// ---------------------------------------------------------------------------

interface Constraint {
  field: string;
  op: '==' | 'in' | '>=' | '<=' | '>' | '<' | '!=';
  value: unknown;
}
interface Order {
  field: string;
  dir: 'asc' | 'desc';
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : 1;
  return String(a) < String(b) ? -1 : 1;
}

function matches(doc: DocData, c: Constraint): boolean {
  const value = doc[c.field];
  switch (c.op) {
    case '==':
      return JSON.stringify(value) === JSON.stringify(c.value);
    case '!=':
      return JSON.stringify(value) !== JSON.stringify(c.value);
    case 'in':
      return Array.isArray(c.value) && c.value.some((v) => JSON.stringify(v) === JSON.stringify(value));
    case '>=':
    case '<=':
    case '>':
    case '<': {
      // Firestore excludes documents where the field is missing.
      if (value === undefined || value === null) return false;
      const cmp = compareValues(value, c.value);
      if (c.op === '>=') return cmp >= 0;
      if (c.op === '<=') return cmp <= 0;
      if (c.op === '>') return cmp > 0;
      return cmp < 0;
    }
    default:
      return false;
  }
}

export class FakeDocRef {
  constructor(
    public readonly id: string,
    public readonly collection: FakeCollection
  ) {}

  async get() {
    const data = this.collection.store.get(this.id);
    if (data === undefined) {
      return { id: this.id, exists: false, data: () => undefined, ref: this };
    }
    return { id: this.id, exists: true, data: () => clone(data), ref: this };
  }

  async set(data: DocData, options?: { merge?: boolean }): Promise<void> {
    const existing = options?.merge ? this.collection.store.get(this.id) ?? {} : {};
    this.collection.store.set(this.id, { ...clone(existing), ...clone(data) });
  }

  async update(data: DocData): Promise<void> {
    const existing = this.collection.store.get(this.id);
    if (existing === undefined) throw new Error(`No document to update: ${this.collection.name}/${this.id}`);
    this.collection.store.set(this.id, { ...existing, ...clone(data) });
  }

  async delete(): Promise<void> {
    this.collection.store.delete(this.id);
  }
}

export class FakeCollection {
  constructor(
    public readonly name: string,
    public readonly store: Map<string, DocData>
  ) {}

  doc(id?: string): FakeDocRef {
    return new FakeDocRef(id ?? randomUUID(), this);
  }

  async add(data: DocData): Promise<{ id: string }> {
    const id = randomUUID();
    this.store.set(id, clone(data));
    return { id };
  }

  where(field: string, op: Constraint['op'], value: unknown): FakeQuery {
    return new FakeQuery(this, [{ field, op, value }]);
  }

  orderBy(field: string, dir: Order['dir'] = 'asc'): FakeQuery {
    return new FakeQuery(this, [], [{ field, dir }]);
  }

  limit(n: number): FakeQuery {
    return new FakeQuery(this, [], [], n);
  }

  count(): { get: () => Promise<{ data: () => { count: number } }> } {
    return new FakeQuery(this).count();
  }
}

export class FakeQuery {
  constructor(
    public readonly collection: FakeCollection,
    public readonly wheres: Constraint[] = [],
    public readonly orders: Order[] = [],
    public readonly limitN?: number
  ) {}

  where(field: string, op: Constraint['op'], value: unknown): FakeQuery {
    return new FakeQuery(this.collection, [...this.wheres, { field, op, value }], this.orders, this.limitN);
  }

  orderBy(field: string, dir: Order['dir'] = 'asc'): FakeQuery {
    return new FakeQuery(this.collection, this.wheres, [...this.orders, { field, dir }], this.limitN);
  }

  limit(n: number): FakeQuery {
    return new FakeQuery(this.collection, this.wheres, this.orders, n);
  }

  count(): { get: () => Promise<{ data: () => { count: number } }> } {
    const self = this;
    return {
      get: async () => ({ data: () => ({ count: self.execute().length }) }),
    };
  }

  execute(): { id: string; data: DocData }[] {
    let docs: { id: string; data: DocData }[] = [];
    for (const [id, data] of this.collection.store.entries()) {
      if (this.wheres.every((c) => matches(data, c))) docs.push({ id, data: clone(data) });
    }
    for (const order of [...this.orders].reverse()) {
      docs.sort((a, b) => {
        const cmp = compareValues(a.data[order.field], b.data[order.field]);
        return order.dir === 'desc' ? -cmp : cmp;
      });
    }
    if (this.limitN !== undefined) docs = docs.slice(0, this.limitN);
    return docs;
  }

  async get() {
    const docs = this.execute().map(({ id, data }) => ({
      id,
      exists: true,
      data: () => clone(data),
      ref: new FakeDocRef(id, this.collection),
    }));
    return { docs, empty: docs.length === 0, size: docs.length };
  }
}

export class FakeBatch {
  private ops: (() => Promise<void>)[] = [];

  delete(ref: FakeDocRef): this {
    this.ops.push(() => ref.delete());
    return this;
  }

  update(ref: FakeDocRef, data: DocData): this {
    this.ops.push(() => ref.update(data));
    return this;
  }

  set(ref: FakeDocRef, data: DocData, options?: { merge?: boolean }): this {
    this.ops.push(() => ref.set(data, options));
    return this;
  }

  async commit(): Promise<void> {
    for (const op of this.ops) await op();
    this.ops = [];
  }
}

export class FakeFirestore {
  readonly stores = new Map<string, Map<string, DocData>>();
  private txChain: Promise<unknown> = Promise.resolve();

  collection(name: string): FakeCollection {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    return new FakeCollection(name, this.stores.get(name)!);
  }

  batch(): FakeBatch {
    return new FakeBatch();
  }

  /** Simplified transaction: serialized, writes applied immediately. */
  runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
    const tx = {
      get: (ref: FakeDocRef) => ref.get(),
      set: (ref: FakeDocRef, data: DocData, options?: { merge?: boolean }) => ref.set(data, options),
      update: (ref: FakeDocRef, data: DocData) => ref.update(data),
      delete: (ref: FakeDocRef) => ref.delete(),
    };
    const result = this.txChain.then(() => fn(tx));
    this.txChain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  reset(): void {
    this.stores.clear();
    this.txChain = Promise.resolve();
  }
}

export const fakeDb = new FakeFirestore();

// ---------------------------------------------------------------------------
// Auth fake
// ---------------------------------------------------------------------------

export interface FakeTokenPayload {
  uid: string;
  email: string;
  name?: string;
}

export const fakeAuthState = {
  tokens: new Map<string, FakeTokenPayload>(),
  usersByEmail: new Map<string, string>(),
};

export const fakeAuth = {
  async verifyIdToken(token: string) {
    const payload = fakeAuthState.tokens.get(token);
    if (!payload) throw new Error('id token has been revoked or is invalid');
    return payload;
  },
  async getUserByEmail(email: string) {
    const uid = fakeAuthState.usersByEmail.get(email.toLowerCase());
    if (!uid) {
      const err = new Error('There is no user record corresponding to this identifier.');
      (err as unknown as { code: string }).code = 'auth/user-not-found';
      throw err;
    }
    return { uid };
  },
  async deleteUser(uid: string) {
    for (const [token, payload] of fakeAuthState.tokens.entries()) {
      if (payload.uid === uid) fakeAuthState.tokens.delete(token);
    }
  },
};

export function resetFakeAuth(): void {
  fakeAuthState.tokens.clear();
  fakeAuthState.usersByEmail.clear();
}

// ---------------------------------------------------------------------------
// Storage fake
// ---------------------------------------------------------------------------

export const fakeStorageState = {
  files: new Map<string, { buffer: Buffer; contentType: string }>(),
};

function makeFileObject(path: string) {
  const state = fakeStorageState.files;
  return {
    async exists(): Promise<[boolean]> {
      return [state.has(path)];
    },
    async download(): Promise<[Buffer]> {
      const file = state.get(path);
      if (!file) {
        const err = new Error('No such object: ' + path);
        (err as unknown as { code: string }).code = 'ENOENT';
        throw err;
      }
      return [file.buffer];
    },
    async getMetadata(): Promise<[Record<string, unknown>]> {
      const file = state.get(path);
      return [{ contentType: file?.contentType ?? 'application/octet-stream', size: file?.buffer.length ?? 0 }];
    },
    async save(buffer: Buffer, options?: { contentType?: string }): Promise<void> {
      state.set(path, { buffer, contentType: options?.contentType ?? 'application/octet-stream' });
    },
    async getSignedUrl(): Promise<[string]> {
      return [`https://storage.test/signed/${encodeURIComponent(path)}`];
    },
    async delete(): Promise<void> {
      state.delete(path);
    },
  };
}

export const fakeStorage = {
  bucket: () => ({
    file: (path: string) => makeFileObject(path),
  }),
};

export function resetFakeStorage(): void {
  fakeStorageState.files.clear();
}

// ---------------------------------------------------------------------------
// Email capture (Resend mock records sends here)
// ---------------------------------------------------------------------------

export const sentEmails: { to: string | string[]; subject: string; html: string }[] = [];

export function resetAll(): void {
  fakeDb.reset();
  resetFakeAuth();
  resetFakeStorage();
  sentEmails.length = 0;
}