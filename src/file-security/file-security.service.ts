import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type FileScanResult = {
  status: 'clean' | 'infected';
  engine: 'ClamAV';
  engineVersion: string;
  scannedAt: string;
  signature: string | null;
};

@Injectable()
export class FileSecurityService {
  constructor(private readonly config: ConfigService) {}

  async scanBuffer(buffer: Buffer): Promise<FileScanResult> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      throw new ServiceUnavailableException('The file could not be submitted to the security scanner.');
    }
    const scannerOrigin = this.config.get<string>('FILE_SCANNER_URL');
    const apiKey = this.config.get<string>('FILE_SCANNER_API_KEY');
    if (!scannerOrigin || !apiKey) {
      throw new ServiceUnavailableException('The file security scanner is not configured.');
    }
    let endpoint: URL;
    try { endpoint = new URL('/v1/scan', scannerOrigin); }
    catch { throw new ServiceUnavailableException('The file security scanner configuration is invalid.'); }
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname))) {
      throw new ServiceUnavailableException('The file security scanner must use HTTPS or a local development endpoint.');
    }
    const configuredTimeout = Number(this.config.get<string>('FILE_SCANNER_TIMEOUT_MS') ?? 70000);
    const timeoutMs = Number.isInteger(configuredTimeout) && configuredTimeout >= 1000 && configuredTimeout <= 120000 ? configuredTimeout : 70000;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(buffer.length) },
        body: buffer,
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
    } catch {
      throw new ServiceUnavailableException('The file security scanner is unavailable. The file remains quarantined.');
    }
    if (!response.ok) throw new ServiceUnavailableException('The file security scanner did not complete successfully. The file remains quarantined.');
    let result: unknown;
    try { result = await response.json(); }
    catch { throw new ServiceUnavailableException('The file security scanner returned an invalid response. The file remains quarantined.'); }
    if (!result || typeof result !== 'object') throw new ServiceUnavailableException('The file security scanner returned an invalid response. The file remains quarantined.');
    const candidate = result as Record<string, unknown>;
    if (candidate.status !== 'clean' && candidate.status !== 'infected') {
      throw new ServiceUnavailableException('The file security scanner returned an indeterminate result. The file remains quarantined.');
    }
    if (candidate.engine !== 'ClamAV' || typeof candidate.engineVersion !== 'string' || !candidate.engineVersion.trim()) {
      throw new ServiceUnavailableException('The file security scanner returned incomplete engine information. The file remains quarantined.');
    }
    const scannedAt = typeof candidate.scannedAt === 'string' && Number.isFinite(Date.parse(candidate.scannedAt))
      ? new Date(candidate.scannedAt).toISOString()
      : new Date().toISOString();
    return {
      status: candidate.status,
      engine: 'ClamAV',
      engineVersion: candidate.engineVersion.slice(0, 120),
      scannedAt,
      signature: typeof candidate.signature === 'string' ? candidate.signature.slice(0, 200) : null,
    };
  }
}
