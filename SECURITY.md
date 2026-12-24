# CardVault Security Notes

CardVault is a local-first decision aid, not financial advice. The bank statement always wins.

## Never Stored or Accepted
- Full card numbers (13-19 digit Luhn-valid numbers are blocked by the guardrail module and leak gate), CVV, expiry dates, PINs, OTPs, net-banking credentials, SMS content, or email access.
- Only an optional 4-digit last4 and nickname identify a card.

## Recommended HTTP CSP Header
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'

## Residual Risks
- Trusting the host serving static app files on first install and on each user-approved update (largest residual risk; verify SHA256SUMS.txt).
- Compromised OS, spyware, keyloggers, malicious browser extensions, shoulder surfing, and OS screenshots.
- Weak passphrases guessed offline, or permanent data loss if both passphrase and recovery key are lost.
- JavaScript string memory cannot be guaranteed wiped before garbage collection; locking clears active handles and keys.
