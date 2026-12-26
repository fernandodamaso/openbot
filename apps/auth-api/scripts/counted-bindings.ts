export class CountedStatement implements D1PreparedStatement {
  constructor(
    readonly source: D1PreparedStatement,
    readonly sql: string,
    readonly note: () => void,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new CountedStatement(this.source.bind(...values), this.sql, this.note);
  }

  async first<T>(column?: string): Promise<T | null> {
    this.note();
    return column === undefined ? this.source.first<T>() : this.source.first<T>(column);
  }

  async run<T>(): Promise<D1Result<T>> {
    this.note();
    return this.source.run<T>();
  }

  async all<T>(): Promise<D1Result<T>> {
    this.note();
    return this.source.all<T>();
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<[string[], ...T[]] | T[]> {
    this.note();
    return options?.columnNames ? this.source.raw<T>({ columnNames: true }) : this.source.raw<T>();
  }
}

interface StubMethods {
  readonly [method: string]: unknown;
}

interface MissingMethod {
  readonly name: string;
  readonly error: string;
}

function countedStub<T extends StubMethods>(stub: T, note: (method: string) => void, missing?: MissingMethod): T {
  return new Proxy(stub, {
    get(target, property) {
      if (typeof property !== "string") return undefined;
      if (property === missing?.name) {
        return () => {
          note(property);
          return Promise.reject(new TypeError(missing.error));
        };
      }
      const value = target[property];
      if (property === "then" || typeof value !== "function") return value;
      return (...args: unknown[]) => {
        note(property);
        return Function.prototype.apply.call(value, target, args);
      };
    },
  });
}

export function countedNamespace<T extends Rpc.DurableObjectBranded | undefined>(
  namespace: DurableObjectNamespace<T>,
  note: (method: string) => void,
  missing?: MissingMethod,
): DurableObjectNamespace<T> {
  return {
    newUniqueId: (options) => namespace.newUniqueId(options),
    idFromName: (name) => namespace.idFromName(name),
    idFromString: (id) => namespace.idFromString(id),
    get: (id, options) => countedStub(namespace.get(id, options), note, missing),
    getByName: (name, options) => countedStub(namespace.getByName(name, options), note, missing),
    jurisdiction: (jurisdiction) => countedNamespace(namespace.jurisdiction(jurisdiction), note, missing),
  };
}
