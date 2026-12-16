import { EventEmitter, type Event } from "./types.js";

export interface SecretStorageChangeEvent {
  readonly key: string;
}

export interface SecretStorage {
  readonly onDidChange: Event<SecretStorageChangeEvent>;
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemorySecretStorage implements SecretStorage {
  private readonly values = new Map<string, string>();
  private readonly changeEmitter = new EventEmitter<SecretStorageChangeEvent>();
  readonly onDidChange = this.changeEmitter.event;

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    assertSecretKey(key);
    this.values.set(key, value);
    this.changeEmitter.fire({ key });
  }

  async delete(key: string): Promise<void> {
    assertSecretKey(key);
    const existed = this.values.delete(key);
    if (existed) {
      this.changeEmitter.fire({ key });
    }
  }
}

function assertSecretKey(key: string): void {
  if (typeof key !== "string" || key.length === 0) {
    throw new Error("SecretStorage requires a non-empty string key");
  }
}
