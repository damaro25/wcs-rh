import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service';
import {
  KeyRing,
  blindIndex,
  decryptBytes,
  decryptField,
  encryptBytes,
  encryptField,
  parseKeyRing,
} from './field-crypto';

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

  encryptBytes(plain: Uint8Array): Buffer {
    return encryptBytes(this.ring, plain);
  }

  decryptBytes(payload: Uint8Array): Buffer {
    return decryptBytes(this.ring, payload);
  }

  blindIndex(value: string): string {
    return blindIndex(this.hmacKey, value);
  }
}
