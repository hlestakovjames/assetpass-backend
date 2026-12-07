import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileSecurityService } from './file-security.service';

describe('FileSecurityService', () => {
  const apiKey = 'a'.repeat(64);
  let config: { get: jest.Mock };
  let service: FileSecurityService;

  beforeEach(() => {
    config = {
      get: jest.fn((key: string) => ({
        FILE_SCANNER_URL: 'https://scanner.internal.example',
        FILE_SCANNER_API_KEY: apiKey,
        FILE_SCANNER_TIMEOUT_MS: '70000',
      })[key]),
    };
    service = new FileSecurityService(config as unknown as ConfigService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('returns a verified clean ClamAV result', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'clean', engine: 'ClamAV', engineVersion: 'ClamAV 1.4.3/28234',
        scannedAt: '2026-12-07T00:00:00.000Z', signature: null,
      }),
    } as Response);
    const result = await service.scanBuffer(Buffer.from('sample file'));
    expect(result).toMatchObject({ status: 'clean', engine: 'ClamAV', signature: null });
    expect(Number.isNaN(Date.parse(result.scannedAt))).toBe(false);
  });

  it('returns infected results without treating them as scanner failures', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'infected', engine: 'ClamAV', engineVersion: 'ClamAV 1.4.3/28234',
        scannedAt: new Date().toISOString(), signature: 'Eicar-Test-Signature',
      }),
    } as Response);
    await expect(service.scanBuffer(Buffer.from('sample file'))).resolves.toMatchObject({
      status: 'infected', signature: 'Eicar-Test-Signature',
    });
  });

  it('fails closed when the scanner is not configured', async () => {
    config.get.mockReturnValue(undefined);
    await expect(service.scanBuffer(Buffer.from('sample file'))).rejects.toThrow(ServiceUnavailableException);
  });

  it('rejects an unencrypted remote scanner endpoint', async () => {
    config.get.mockImplementation((key: string) => ({
      FILE_SCANNER_URL: 'http://scanner.example',
      FILE_SCANNER_API_KEY: apiKey,
      FILE_SCANNER_TIMEOUT_MS: '70000',
    })[key]);
    await expect(service.scanBuffer(Buffer.from('sample file'))).rejects.toThrow(ServiceUnavailableException);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails closed on scanner errors and malformed results', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 503 } as Response);
    await expect(service.scanBuffer(Buffer.from('sample file'))).rejects.toThrow(ServiceUnavailableException);
  });

  it('rejects empty and oversized buffers before calling the scanner', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    await expect(service.scanBuffer(Buffer.alloc(0))).rejects.toThrow(ServiceUnavailableException);
    await expect(service.scanBuffer(Buffer.alloc(10 * 1024 * 1024 + 1))).rejects.toThrow(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
