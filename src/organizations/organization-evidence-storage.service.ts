import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';

export interface OrganizationEvidenceObjectMetadata {
  applicationId: string;
  evidenceId: string;
  evidenceType: string;
}

export interface PresignedOrganizationEvidenceUpload {
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface OrganizationEvidenceHeadResult {
  contentLength: number;
  contentType: string;
  metadata: Record<string, string>;
}

type StorageConfig = {
  endpoint: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

const UPLOAD_URL_TTL_SECONDS = 300;
const DOWNLOAD_URL_TTL_SECONDS = 300;
const DEFAULT_BUCKET = 'asset-evidence';

@Injectable()
export class OrganizationEvidenceStorageService {
  createPresignedUpload(
    objectKey: string,
    contentType: string,
    contentLength: number,
    metadata: OrganizationEvidenceObjectMetadata,
  ): PresignedOrganizationEvidenceUpload {
    const config = this.getConfig();
    const objectUrl = this.objectUrl(config, objectKey);
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const signedHeaders = [
      'content-length',
      'content-type',
      'host',
      'x-amz-meta-assetpass-application-id',
      'x-amz-meta-assetpass-evidence-id',
      'x-amz-meta-assetpass-evidence-type',
    ].join(';');
    const canonicalHeaders = [
      `content-length:${contentLength}`,
      `content-type:${contentType}`,
      `host:${objectUrl.host}`,
      `x-amz-meta-assetpass-application-id:${metadata.applicationId}`,
      `x-amz-meta-assetpass-evidence-id:${metadata.evidenceId}`,
      `x-amz-meta-assetpass-evidence-type:${metadata.evidenceType}`,
    ].join('\n') + '\n';
    const query: Array<[string, string]> = [
      ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
      ['X-Amz-Credential', `${config.accessKeyId}/${credentialScope}`],
      ['X-Amz-Date', amzDate],
      ['X-Amz-Expires', String(UPLOAD_URL_TTL_SECONDS)],
      ['X-Amz-SignedHeaders', signedHeaders],
    ];
    const canonicalRequest = [
      'PUT',
      objectUrl.pathname,
      canonicalQuery(query),
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    objectUrl.search = `${canonicalQuery(query)}&X-Amz-Signature=${signature}`;

    return {
      uploadUrl: objectUrl.toString(),
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-amz-meta-assetpass-application-id': metadata.applicationId,
        'x-amz-meta-assetpass-evidence-id': metadata.evidenceId,
        'x-amz-meta-assetpass-evidence-type': metadata.evidenceType,
      },
      expiresAt: new Date(now.getTime() + UPLOAD_URL_TTL_SECONDS * 1000),
    };
  }

  createPresignedDownload(objectKey: string, contentType: string, originalFileName: string, expiresInSeconds = DOWNLOAD_URL_TTL_SECONDS) {
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > DOWNLOAD_URL_TTL_SECONDS) {
      throw new ServiceUnavailableException('The private evidence download lifetime must be between 1 and 300 seconds.');
    }
    const config = this.getConfig();
    const objectUrl = this.objectUrl(config, objectKey);
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const safeFileName = originalFileName.replace(/[\"\\\r\n]/g, '_').slice(0, 200);
    const query: Array<[string, string]> = [
      ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
      ['X-Amz-Credential', `${config.accessKeyId}/${credentialScope}`],
      ['X-Amz-Date', amzDate],
      ['X-Amz-Expires', String(expiresInSeconds)],
      ['X-Amz-SignedHeaders', 'host'],
      ['response-content-disposition', `attachment; filename=\"${safeFileName}\"`],
      ['response-content-type', contentType],
    ];
    const canonicalHeaders = `host:${objectUrl.host}\n`;
    const canonicalRequest = [
      'GET',
      objectUrl.pathname,
      canonicalQuery(query),
      canonicalHeaders,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    objectUrl.search = `${canonicalQuery(query)}&X-Amz-Signature=${signature}`;
    return { downloadUrl: objectUrl.toString(), expiresAt: new Date(now.getTime() + expiresInSeconds * 1000) };
  }
  async headObject(objectKey: string): Promise<OrganizationEvidenceHeadResult> {
    const config = this.getConfig();
    const url = this.objectUrl(config, objectKey);
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalHeaders = [
      `host:${url.host}`,
      'x-amz-content-sha256:UNSIGNED-PAYLOAD',
      `x-amz-date:${amzDate}`,
    ].join('\n') + '\n';
    const canonicalRequest = [
      'HEAD',
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    const authorization = [
      'AWS4-HMAC-SHA256',
      `Credential=${config.accessKeyId}/${credentialScope},`,
      `SignedHeaders=${signedHeaders},`,
      `Signature=${signature}`,
    ].join(' ');

    const response = await fetch(url, {
      method: 'HEAD',
      headers: {
        Authorization: authorization,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new ServiceUnavailableException('The uploaded evidence object could not be verified in private storage.');
    }

    return {
      contentLength: Number(response.headers.get('content-length') ?? 0),
      contentType: response.headers.get('content-type') ?? '',
      metadata: {
        applicationId: response.headers.get('x-amz-meta-assetpass-application-id') ?? '',
        evidenceId: response.headers.get('x-amz-meta-assetpass-evidence-id') ?? '',
        evidenceType: response.headers.get('x-amz-meta-assetpass-evidence-type') ?? '',
      },
    };
  }

  async copyObject(sourceObjectKey: string, destinationObjectKey: string): Promise<void> {
    const config = this.getConfig();
    const destinationUrl = this.objectUrl(config, destinationObjectKey);
    const source = `/${awsEncode(config.bucket)}/${sourceObjectKey.split('/').map(awsEncode).join('/')}`;
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-copy-source;x-amz-date;x-amz-metadata-directive';
    const canonicalHeaders = [
      `host:${destinationUrl.host}`,
      'x-amz-content-sha256:UNSIGNED-PAYLOAD',
      `x-amz-copy-source:${source}`,
      `x-amz-date:${amzDate}`,
      'x-amz-metadata-directive:COPY',
    ].join('\\n') + '\\n';
    const canonicalRequest = [
      'PUT',
      destinationUrl.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    const authorization = [
      'AWS4-HMAC-SHA256',
      `Credential=${config.accessKeyId}/${credentialScope},`,
      `SignedHeaders=${signedHeaders},`,
      `Signature=${signature}`,
    ].join(' ');

    const response = await fetch(destinationUrl, {
      method: 'PUT',
      headers: {
        Authorization: authorization,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
        'x-amz-copy-source': source,
        'x-amz-date': amzDate,
        'x-amz-metadata-directive': 'COPY',
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new ServiceUnavailableException('The verified evidence object could not be isolated from its upload URL.');
    }
  }

  async readObjectPrefix(objectKey: string, byteCount = 1024): Promise<Buffer> {
    if (!Number.isInteger(byteCount) || byteCount < 8 || byteCount > 4096) {
      throw new ServiceUnavailableException('The evidence signature inspection range is invalid.');
    }
    const config = this.getConfig();
    const url = this.objectUrl(config, objectKey);
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const range = `bytes=0-${byteCount - 1}`;
    const signedHeaders = 'host;range;x-amz-content-sha256;x-amz-date';
    const canonicalHeaders = [
      `host:${url.host}`,
      `range:${range}`,
      'x-amz-content-sha256:UNSIGNED-PAYLOAD',
      `x-amz-date:${amzDate}`,
    ].join('\\n') + '\\n';
    const canonicalRequest = [
      'GET',
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    const authorization = [
      'AWS4-HMAC-SHA256',
      `Credential=${config.accessKeyId}/${credentialScope},`,
      `SignedHeaders=${signedHeaders},`,
      `Signature=${signature}`,
    ].join(' ');

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: authorization,
        Range: range,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new ServiceUnavailableException('The uploaded evidence file signature could not be inspected in private storage.');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.subarray(0, byteCount);
  }

  async deleteObject(objectKey: string): Promise<void> {
    const config = this.getConfig();
    const url = this.objectUrl(config, objectKey);
    const now = new Date();
    const amzDate = formatAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalHeaders = [
      `host:${url.host}`,
      'x-amz-content-sha256:UNSIGNED-PAYLOAD',
      `x-amz-date:${amzDate}`,
    ].join('\n') + '\n';
    const canonicalRequest = [
      'DELETE',
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256(canonicalRequest),
    ].join('\n');
    const signature = hmacHex(signingKey(config.secretAccessKey, dateStamp, config.region), stringToSign);
    const authorization = [
      'AWS4-HMAC-SHA256',
      `Credential=${config.accessKeyId}/${credentialScope},`,
      `SignedHeaders=${signedHeaders},`,
      `Signature=${signature}`,
    ].join(' ');

    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: authorization,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      },
      cache: 'no-store',
    });
    if (!response.ok && response.status !== 404) {
      throw new ServiceUnavailableException('The invalid evidence object could not be removed from private storage.');
    }
  }

  async readObject(objectKey: string, contentType: string, originalFileName: string, maximumBytes: number): Promise<Buffer> {
    if (!Number.isInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > 10 * 1024 * 1024) {
      throw new ServiceUnavailableException('The evidence scan byte limit is invalid.');
    }
    const download = this.createPresignedDownload(objectKey, contentType, originalFileName, DOWNLOAD_URL_TTL_SECONDS);
    const response = await fetch(download.downloadUrl, { method: 'GET', cache: 'no-store' });
    if (!response.ok) {
      throw new ServiceUnavailableException('The private evidence object could not be read for security scanning.');
    }
    const declaredLength = Number(response.headers.get('content-length') ?? 0);
    if (!Number.isInteger(declaredLength) || declaredLength < 1 || declaredLength > maximumBytes) {
      throw new ServiceUnavailableException('The private evidence object has an invalid size for security scanning.');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== declaredLength || bytes.length > maximumBytes) {
      throw new ServiceUnavailableException('The private evidence object changed while being read for security scanning.');
    }
    return bytes;
  }

  private getConfig(): StorageConfig {
    const endpointInput = process.env.AWS_ENDPOINT_URL_S3?.trim() ?? '';
    const region = process.env.AWS_REGION?.trim() ?? '';
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim() ?? '';
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim() ?? '';
    const bucket = process.env.ASSET_EVIDENCE_BUCKET?.trim() || DEFAULT_BUCKET;

    if (!endpointInput || !region || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException('Private organisation evidence storage is not configured for this environment.');
    }

    let endpoint: URL;
    try {
      endpoint = new URL(endpointInput);
    } catch {
      throw new ServiceUnavailableException('The private evidence storage endpoint is invalid.');
    }
    if (
      endpoint.protocol !== 'https:' ||
      !endpoint.hostname.includes('.storage.') ||
      !endpoint.hostname.endsWith('.aws.neon.tech') ||
      (endpoint.pathname !== '/' && endpoint.pathname !== '') ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.username ||
      endpoint.password
    ) {
      throw new ServiceUnavailableException('The private evidence storage endpoint is not an approved Neon Object Storage endpoint.');
    }
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
      throw new ServiceUnavailableException('The private evidence storage bucket name is invalid.');
    }

    return { endpoint, region, accessKeyId, secretAccessKey, bucket };
  }

  private objectUrl(config: StorageConfig, objectKey: string): URL {
    const keyPath = objectKey.split('/').map(awsEncode).join('/');
    const url = new URL(config.endpoint.toString());
    url.pathname = `/${awsEncode(config.bucket)}/${keyPath}`;
    url.search = '';
    return url;
  }
}

function formatAmzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalQuery(entries: Array<[string, string]>): string {
  return entries
    .map(([key, value]) => [awsEncode(key), awsEncode(value)] as const)
    .sort(([leftKey, leftValue], [rightKey, rightValue]) =>
      leftKey === rightKey ? leftValue.localeCompare(rightValue) : leftKey.localeCompare(rightKey),
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest();
}

function hmacHex(key: Buffer | string, value: string): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

function signingKey(secretAccessKey: string, dateStamp: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, 's3');
  return hmac(serviceKey, 'aws4_request');
}
