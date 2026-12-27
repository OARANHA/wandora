// Self-hosted JSONL exporter for redacted Mastra spans.
// No network client, no external URL, no third-party exporter. Writes only
// allowlisted end-of-span records to a local directory with bounded rotation.

import { appendFile, chmod, mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  REDACTION_POLICY,
  sanitizeExportedSpan,
} from './redaction.mjs';

export const OBSERVABILITY_SCHEMA_VERSION = 'wandora.mastra.observability.v1';
export const DEFAULT_FILE_NAME = 'spans.jsonl';
export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 2;

function positiveIntegerOrZero(value, name) {
  if (!Number.isInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative integer`);
  return value;
}

export class SelfHostedJsonlExporter {
  name = 'wandora-selfhosted-jsonl-v1';

  #directory;
  #fileName;
  #filePath;
  #maxBytes;
  #maxFiles;
  #clock;
  #queue = Promise.resolve();
  #writtenCount = 0;
  #droppedCount = 0;
  #lastErrorCode = null;

  constructor({
    directory,
    fileName = DEFAULT_FILE_NAME,
    maxBytes = DEFAULT_MAX_BYTES,
    maxFiles = DEFAULT_MAX_FILES,
    clock = () => new Date(),
  } = {}) {
    if (typeof directory !== 'string' || directory.trim().length === 0) {
      throw new TypeError('directory is required');
    }
    if (
      typeof fileName !== 'string'
      || fileName.length === 0
      || fileName !== path.basename(fileName)
      || fileName.includes('..')
      || fileName.includes('/')
      || fileName.includes('\\')
    ) {
      throw new TypeError('fileName must be a plain file name inside directory');
    }
    this.#directory = path.resolve(directory);
    this.#fileName = fileName;
    this.#filePath = path.join(this.#directory, fileName);
    this.#maxBytes = positiveIntegerOrZero(maxBytes, 'maxBytes');
    this.#maxFiles = positiveIntegerOrZero(maxFiles, 'maxFiles');
    this.#clock = typeof clock === 'function' ? clock : () => new Date();
  }

  get filePath() {
    return this.#filePath;
  }

  get stats() {
    return {
      writtenCount: this.#writtenCount,
      droppedCount: this.#droppedCount,
      lastErrorCode: this.#lastErrorCode,
    };
  }

  #record(event) {
    const span = sanitizeExportedSpan(event.exportedSpan);
    return {
      schemaVersion: OBSERVABILITY_SCHEMA_VERSION,
      exportedAt: this.#clock().toISOString(),
      eventType: 'span_ended',
      policy: REDACTION_POLICY,
      span,
    };
  }

  async #rotate() {
    const archive = (index) => `${this.#filePath}.${index}`;
    if (this.#maxFiles === 0) {
      try { await unlink(this.#filePath); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      return;
    }
    try { await unlink(archive(this.#maxFiles)); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    for (let index = this.#maxFiles - 1; index >= 1; index -= 1) {
      try {
        await rename(archive(index), archive(index + 1));
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    try {
      await rename(this.#filePath, archive(1));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  async #write(event) {
    try {
      const record = this.#record(event);
      const line = `${JSON.stringify(record)}\n`;
      const bytes = Buffer.byteLength(line, 'utf8');
      await mkdir(this.#directory, { recursive: true, mode: 0o700 });
      let currentSize = 0;
      try {
        currentSize = (await stat(this.#filePath)).size;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      if (this.#maxBytes > 0 && currentSize > 0 && currentSize + bytes > this.#maxBytes) {
        await this.#rotate();
      }
      await appendFile(this.#filePath, line, { encoding: 'utf8', mode: 0o600 });
      await chmod(this.#filePath, 0o600);
      this.#writtenCount += 1;
      this.#lastErrorCode = null;
    } catch {
      // Observability must never break the supervised run. Failed writes are
      // counted and dropped; raw spans are never emitted to logs or network.
      this.#droppedCount += 1;
      this.#lastErrorCode = 'write-failed';
    }
  }

  exportTracingEvent(event) {
    if (!event || typeof event !== 'object' || event.type !== 'span_ended') {
      return Promise.resolve();
    }
    const operation = this.#queue.then(() => this.#write(event));
    this.#queue = operation.catch(() => {});
    return operation;
  }

  async flush() {
    await this.#queue;
  }

  async shutdown() {
    await this.#queue;
  }
}
