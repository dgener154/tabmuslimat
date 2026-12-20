# Security Specification — SITAB Cloud (Firestore)

## 1. Data Invariants
- Every private read and every write requires `request.auth != null && request.auth.token.email_verified == true`.
- Only verified Admin (`d.gener154@gmail.com` or member in `/admins/{uid}`) can mutate master settings, academic years, classes, savings types, staff/parent role links, SPP tariffs/periods/discounts, or approve/reject withdrawals.
- Active Staff (`ADMIN` or `BENDAHARA` in `/staff/{uid}` or `/admins/{uid}`) can record savings transactions, SPP payments, receipts, balance caches, and WhatsApp delivery logs.
- Parents/Students (`/parentLinks/{uid}`) can ONLY read/list documents belonging to their own linked `studentIds` and submit `MENUNGGU_PERSETUJUAN` withdrawal requests for their own linked student.
- Terminal withdrawal states (`DISETUJUI`, `DITOLAK`) cannot be changed back by non-admins.
- `auditLog` records are append-only (no client update/delete except admin cleanup if needed — strictly `allow update, delete: if false;`).
- `publicConfig/branding` contains strictly non-PII display fields for the login screen.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/siswa/SIS-001` -> `PERMISSION_DENIED`.
2. Unverified email spoofing `d.gener154@gmail.com` with `email_verified: false` -> `PERMISSION_DENIED`.
3. Parent reading another student's `/siswa/SIS-999` not in `studentIds` -> `PERMISSION_DENIED`.
4. Parent listing `/transaksi` without `idSiswa` scoping -> `PERMISSION_DENIED`.
5. Parent creating `/penarikan` with pre-set `status: "DISETUJUI"` -> `PERMISSION_DENIED`.
6. Parent creating `/penarikan` with `idPemohon` spoofed to another UID -> `PERMISSION_DENIED`.
7. Parent escalating their own `/staff/{uid}` doc with `role: "ADMIN"` -> `PERMISSION_DENIED`.
8. Non-admin modifying `/settings/main` -> `PERMISSION_DENIED`.
9. Injecting a 1,500-char poisoned document ID `/siswa/<1500 chars>` -> `PERMISSION_DENIED`.
10. Creating `/transaksi` with a shadow field `isHacked: true` -> `PERMISSION_DENIED`.
11. Updating `/auditLog/{id}` after creation -> `PERMISSION_DENIED`.
12. Creating `/transaksi` with invalid `jenisTabungan: "UNKNOWN"` or negative non-adjustment nominal -> `PERMISSION_DENIED`.
