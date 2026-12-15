import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Persists Discord user -> public Sepolia address mappings in a local JSON file.
 */
export class AddressStore {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this.filePath = filePath;
    this.records = new Map();
  }

  async load() {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [userId, entry] of Object.entries(parsed)) {
          if (entry && typeof entry.address === "string") {
            this.records.set(userId, entry);
          }
        }
      }
    } catch (err) {
      if (err && err.code === "ENOENT") {
        await this.save();
        return;
      }
      throw err;
    }
  }

  async save() {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    const serialized = JSON.stringify(Object.fromEntries(this.records), null, 2) + "\n";
    await writeFile(tmpPath, serialized, "utf8");
    await rename(tmpPath, this.filePath);
  }

  /**
   * @param {string} userId
   * @param {string} address
   * @param {string} username
   */
  async set(userId, address, username) {
    const entry = {
      address,
      username,
      updatedAt: new Date().toISOString(),
    };
    this.records.set(userId, entry);
    await this.save();
    return entry;
  }

  /**
   * @param {string} userId
   */
  get(userId) {
    return this.records.get(userId) ?? null;
  }
}
