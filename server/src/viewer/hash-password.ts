// Prints the scrypt hash of the password on stdin, for UI_PASSWORD_HASH:
//   printf %s "$PASSWORD" | node dist/viewer/hash-password.js
import { text } from 'node:stream/consumers';
import { hashPassword } from './auth.js';

const password = (await text(process.stdin)).replace(/\r?\n$/, '');
if (password.length < 16) {
  console.error('the password must be at least 16 characters');
  process.exit(1);
}
console.log(await hashPassword(password));
