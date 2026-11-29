import { ServiceUnavailableException } from '@nestjs/common';
import { OrganizationEvidenceStorageService } from './organization-evidence-storage.service';

describe('OrganizationEvidenceStorageService', () => {
  const environmentKeys = [
    'AWS_ENDPOINT_URL_S3',
    'AWS_REGION',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'ASSET_EVIDENCE_BUCKET',
  ] as const;
  const originalEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));

  beforeEach(() => {
    process.env.AWS_ENDPOINT_URL_S3 = 'https://br-test.storage.c-1.eu-central-1.aws.neon.tech';
    process.env.AWS_REGION = 'eu-central-1';
    process.env.AWS_ACCESS_KEY_ID = 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-key';
    process.env.ASSET_EVIDENCE_BUCKET = 'asset-evidence';
  });

  afterEach(() => {
    for (const key of environmentKeys) {
      const value = originalEnvironment.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
  });

  it('creates a short-lived path-style SigV4 upload URL with application-bound metadata', () => {
    const service = new OrganizationEvidenceStorageService();
    const result = service.createPresignedUpload(
      'organization-onboarding/application-1/evidence-1',
      'application/pdf',
      2048,
      {
        applicationId: 'application-1',
        evidenceId: 'evidence-1',
        evidenceType: 'registration_certificate',
      },
    );
    const url = new URL(result.uploadUrl);
    expect(url.pathname).toBe('/asset-evidence/organization-onboarding/application-1/evidence-1');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    expect(result.method).toBe('PUT');
    expect(result.headers).toEqual(expect.objectContaining({
      'Content-Type': 'application/pdf',
      'x-amz-meta-assetpass-application-id': 'application-1',
      'x-amz-meta-assetpass-evidence-id': 'evidence-1',
      'x-amz-meta-assetpass-evidence-type': 'registration_certificate',
    }));
  });

  it('creates a short-lived private reviewer download URL with a safe attachment name', () => {
    const service = new OrganizationEvidenceStorageService();
    const result = service.createPresignedDownload(
      'organization-onboarding/application-1/evidence-1',
      'application/pdf',
      'registration-certificate.pdf',
    );
    const url = new URL(result.downloadUrl);
    expect(url.pathname).toContain('/asset-evidence/organization-onboarding/application-1/evidence-1');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('response-content-disposition')).toContain('attachment');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
  });
  it('caps a reviewer download URL to the remaining approved access window', () => {
    const service = new OrganizationEvidenceStorageService();
    const result = service.createPresignedDownload(
      'organization-onboarding/application-1/evidence-1',
      'application/pdf',
      'registration-certificate.pdf',
      37,
    );
    const url = new URL(result.downloadUrl);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('37');
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects download URL lifetimes outside the supported bound', () => {
    const service = new OrganizationEvidenceStorageService();
    expect(() => service.createPresignedDownload('key', 'application/pdf', 'evidence.pdf', 0))
      .toThrow(ServiceUnavailableException);
    expect(() => service.createPresignedDownload('key', 'application/pdf', 'evidence.pdf', 301))
      .toThrow(ServiceUnavailableException);
  });

  it('rejects non-Neon or non-HTTPS storage endpoints before signing credentials', () => {
    process.env.AWS_ENDPOINT_URL_S3 = 'https://example.com';
    const service = new OrganizationEvidenceStorageService();
    expect(() => service.createPresignedUpload('key', 'application/pdf', 100, {
      applicationId: 'application-1',
      evidenceId: 'evidence-1',
      evidenceType: 'other',
    })).toThrow(ServiceUnavailableException);
  });

  it('server-side copies an uploaded object to a new immutable key while preserving metadata', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);
    const service = new OrganizationEvidenceStorageService();
    await service.copyObject(
      'organization-onboarding/pending/application-1/evidence-1',
      'organization-onboarding/immutable/application-1/evidence-1/version-1',
    );
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0];
    expect(String(requestUrl)).toContain('/asset-evidence/organization-onboarding/immutable/application-1/evidence-1/version-1');
    expect(requestOptions?.method).toBe('PUT');
    const requestHeaders = requestOptions?.headers as Record<string, string>;
    expect(requestHeaders['x-amz-copy-source']).toBe('/asset-evidence/organization-onboarding/pending/application-1/evidence-1');
    expect(requestHeaders['x-amz-metadata-directive']).toBe('COPY');
    expect(requestHeaders.Authorization).toContain('SignedHeaders=host;x-amz-content-sha256;x-amz-copy-source;x-amz-date;x-amz-metadata-directive');
  });

  it('signs a bounded GET range request to inspect the uploaded file signature', async () => {
    const bytes = Buffer.from('%PDF-1.7\\n', 'ascii');
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 206,
      headers: new Headers({ 'content-range': 'bytes 0-1023/2048' }),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    } as Response);
    const service = new OrganizationEvidenceStorageService();
    const result = await service.readObjectPrefix('organization-onboarding/application-1/evidence-1');
    expect(result).toEqual(bytes);
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0];
    expect(String(requestUrl)).toContain('/asset-evidence/organization-onboarding/application-1/evidence-1');
    expect(requestOptions?.method).toBe('GET');
    const requestHeaders = requestOptions?.headers as Record<string, string>;
    expect(requestHeaders.Range).toBe('bytes=0-1023');
    expect(requestHeaders.Authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
  });

  it('rejects invalid file signature inspection ranges', async () => {
    const service = new OrganizationEvidenceStorageService();
    await expect(service.readObjectPrefix('key', 0)).rejects.toThrow(ServiceUnavailableException);
  });

  it('signs a private HEAD request and returns stored metadata for server-side verification', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({
        'content-length': '2048',
        'content-type': 'application/pdf',
        'x-amz-meta-assetpass-application-id': 'application-1',
        'x-amz-meta-assetpass-evidence-id': 'evidence-1',
        'x-amz-meta-assetpass-evidence-type': 'registration_certificate',
      }),
    } as Response);
    const service = new OrganizationEvidenceStorageService();
    const result = await service.headObject('organization-onboarding/application-1/evidence-1');
    expect(result).toEqual({
      contentLength: 2048,
      contentType: 'application/pdf',
      metadata: {
        applicationId: 'application-1',
        evidenceId: 'evidence-1',
        evidenceType: 'registration_certificate',
      },
    });
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0];
    expect(String(requestUrl)).toContain('/asset-evidence/organization-onboarding/application-1/evidence-1');
    expect(requestOptions?.method).toBe('HEAD');
    const requestHeaders = requestOptions?.headers as Record<string, string>;
    expect(requestHeaders.Authorization).toContain('AWS4-HMAC-SHA256');
    expect(requestHeaders['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
  });

  it('fails closed when private storage credentials are not configured', () => {
    delete process.env.AWS_SECRET_ACCESS_KEY;
    const service = new OrganizationEvidenceStorageService();
    expect(() => service.createPresignedUpload('key', 'application/pdf', 100, {
      applicationId: 'application-1',
      evidenceId: 'evidence-1',
      evidenceType: 'other',
    })).toThrow(ServiceUnavailableException);
  });
});
