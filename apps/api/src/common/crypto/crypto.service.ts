import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service';
import { KeyRing, blindIndex, decryptField, encryptField, parseKeyRing } from './field-crypto';

@Injectable()
export class CryptoService {
  private readonly ring: KeyRing;
  private readonly hmacKey: string;

  constructor(config: AppConfig) {
    this.ring = parseKeyRing(config.get('DATA_ENCRYPTION_KEYS'));
    this.hmacKey = config.get('DATA_HMAC_KEY');
  }

  encrypt(plaintext: string): Buffer {
    return encryptField(this.ring, plaintext);
  }

  decrypt(payload: Uint8Array): string {
    return decryptField(this.ring, payload);
  }

  blindIndex(value: string): string {
    return blindIndex(this.hmacKey, value);
  }
}
