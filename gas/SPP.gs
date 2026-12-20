/**
 * SITAB - File: SPP.gs
 * Modul Pembayaran SPP terpisah sepenuhnya dari Tabungan Wajib & Reguler.
 * Menggunakan LockService, nomor bukti SPP-YYYYMM-00001, pencegahan tagihan ganda,
 * perhitungan cicilan, pembatalan dengan audit log, dan rekap tunggakan.
 */

function nextSppReceiptNumber_(dateKey) {
  var ym = String(dateKey).slice(0, 7).replace('-', '');
  var prefix = 'SPP-' + ym + '-';
  var rows = readTable_('PEMBAYARAN_SPP');
  var maxSeq = 0;
  rows.forEach(function (r) {
    var no = String(r.NO_BUKTI || '');
    if (no.indexOf(prefix) === 0) {
      var seq = Number(no.slice(prefix.length));
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });
  var next = String(maxSeq + 1);
  while (next.length < 5) next = '0' + next;
  return prefix + next;
}

function findSppDiscount_(idSiswa, periodeKey, allDiscounts) {
  var list = allDiscounts || readTable_('KERINGANAN_SPP');
  var matches = list.filter(function (k) {
    if (String(k.ID_SISWA) !== String(idSiswa)) return false;
    if (String(k.AKTIF).toUpperCase() !== 'TRUE' && k.AKTIF !== true) return false;
    if (String(k.BERLAKU_MULAI) > String(periodeKey)) return false;
    if (k.BERLAKU_SAMPAI && String(k.BERLAKU_SAMPAI) < String(periodeKey)) return false;
    return true;
  });
  if (matches.length === 0) return null;
  var free = matches.find(function (m) { return m.TIPE === 'BEBAS'; });
  return free || matches[matches.length - 1];
}

function computeSppDiscountAmount_(nominalAwal, discount) {
  if (!discount) return 0;
  if (discount.TIPE === 'BEBAS') return nominalAwal;
  if (discount.TIPE === 'PERSEN') {
    var pct = Math.min(100, Math.max(0, Number(discount.NILAI || 0)));
    return Math.min(nominalAwal, Math.round((nominalAwal * pct) / 100));
  }
  return Math.min(nominalAwal, Math.max(0, Math.round(Number(discount.NILAI || 0))));
}

function recalculateSppTagihan_(idTagihan) {
  var bills = readTable_('TAGIHAN_SPP');
  var bill = bills.find(function (b) { return String(b.ID_TAGIHAN) === String(idTagihan); });
  if (!bill) return null;

  var nominalAwal = Number(bill.NOMINAL_AWAL || 0);
  var disc = findSppDiscount_(bill.ID_SISWA, bill.PERIODE_KEY);
  var potongan = computeSppDiscountAmount_(nominalAwal, disc);
  var nominalTagihan = Math.max(0, nominalAwal - potongan);

  var totalDibayar = 0;
  readTable_('PEMBAYARAN_SPP').forEach(function (p) {
    if (p.STATUS !== 'BERHASIL') return;
    var items = [];
    try { items = JSON.parse(p.ITEMS_JSON || '[]'); } catch (e) { items = []; }
    items.forEach(function (it) {
      if (String(it.idTagihan) === String(idTagihan)) {
        totalDibayar += Number(it.nominal || 0);
      }
    });
  });

  var sisaTagihan = Math.max(0, nominalTagihan - totalDibayar);
  var status = 'BELUM_BAYAR';
  if (nominalTagihan === 0 || (disc && disc.TIPE === 'BEBAS')) {
    status = 'DIBEBASKAN';
  } else if (sisaTagihan === 0) {
    status = 'LUNAS';
  } else if (totalDibayar > 0) {
    status = 'CICILAN';
  }

  var updates = {
    POTONGAN: potongan,
    NOMINAL_TAGIHAN: nominalTagihan,
    TOTAL_DIBAYAR: totalDibayar,
    SISA_TAGIHAN: sisaTagihan,
    STATUS: status,
    KETERANGAN_KERINGANAN: disc ? disc.ALASAN : '',
    UPDATED_AT: new Date().toISOString()
  };
  updateRowById_('TAGIHAN_SPP', 'ID_TAGIHAN', idTagihan, updates);
  return Object.assign({}, bill, updates);
}

function generateSppBillsForPeriod_(session, periodeKey) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var period = readTable_('PERIODE_SPP').find(function (p) { return String(p.PERIODE_KEY) === String(periodeKey); });
    if (!period) return { ok: false, error: 'Periode SPP tidak ditemukan.' };
    if (String(period.AKTIF).toUpperCase() !== 'TRUE' && period.AKTIF !== true) {
      return { ok: false, error: 'Periode SPP sedang nonaktif.' };
    }

    var students = readTable_('SISWA').filter(function (s) { return s.STATUS === 'AKTIF'; });
    var classes = readTable_('KELAS');
    var tariffs = readTable_('TARIF_SPP');
    var existingBills = readTable_('TAGIHAN_SPP');
    var discounts = readTable_('KERINGANAN_SPP');

    var existingSet = {};
    existingBills.forEach(function (b) { existingSet[b.ID_SISWA + '::' + b.PERIODE_KEY] = true; });

    var created = 0;
    var skipped = 0;
    var now = new Date().toISOString();

    students.forEach(function (s) {
      var key = s.ID_SISWA + '::' + periodeKey;
      if (existingSet[key]) {
        skipped++;
        return;
      }
      var kelas = classes.find(function (k) { return k.ID_KELAS === s.ID_KELAS; });
      var tarif = tariffs.find(function (t) {
        return t.ID_KELAS === s.ID_KELAS &&
          t.TAHUN_PELAJARAN_ID === period.TAHUN_PELAJARAN_ID &&
          (String(t.AKTIF).toUpperCase() === 'TRUE' || t.AKTIF === true);
      });
      if (!tarif) {
        skipped++;
        return;
      }
      var nominalAwal = Number(tarif.NOMINAL || 0);
      var disc = findSppDiscount_(s.ID_SISWA, periodeKey, discounts);
      var potongan = computeSppDiscountAmount_(nominalAwal, disc);
      var nominalTagihan = Math.max(0, nominalAwal - potongan);
      var status = (nominalTagihan === 0 || (disc && disc.TIPE === 'BEBAS')) ? 'DIBEBASKAN' : 'BELUM_BAYAR';

      appendRowObject_('TAGIHAN_SPP', {
        ID_TAGIHAN: generateSitabId_('TGH'),
        ID_SISWA: s.ID_SISWA,
        NIS: s.NIS,
        NAMA_SISWA: s.NAMA_LENGKAP,
        ID_KELAS: s.ID_KELAS,
        KELAS: kelas ? kelas.NAMA_KELAS : '-',
        TAHUN_PELAJARAN_ID: period.TAHUN_PELAJARAN_ID,
        TAHUN_PELAJARAN: period.TAHUN_PELAJARAN,
        PERIODE_KEY: periodeKey,
        BULAN_LABEL: period.LABEL,
        TANGGAL_JATUH_TEMPO: period.TANGGAL_JATUH_TEMPO,
        NOMINAL_AWAL: nominalAwal,
        POTONGAN: potongan,
        NOMINAL_TAGIHAN: nominalTagihan,
        TOTAL_DIBAYAR: 0,
        SISA_TAGIHAN: nominalTagihan,
        STATUS: status,
        AKTIF: 'TRUE',
        KETERANGAN_KERINGANAN: disc ? disc.ALASAN : '',
        CREATED_AT: now,
        UPDATED_AT: now
      });
      existingSet[key] = true;
      created++;
    });

    writeAuditLog_(
      session.idUser,
      session.username,
      session.role,
      'GENERATE_TAGIHAN_SPP',
      'SPP',
      periodeKey,
      'Generate tagihan SPP ' + periodeKey + ': ' + created + ' dibuat, ' + skipped + ' dilewati.',
      'BERHASIL'
    );
    return { ok: true, created: created, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function recordSppPayment_(session, data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var idSiswa = String(data.idSiswa || '').trim();
    var itemsInput = data.items || [];
    var metode = String(data.metode || 'TUNAI').toUpperCase() === 'TRANSFER' ? 'TRANSFER' : 'TUNAI';
    var keterangan = String(data.keterangan || '').trim();
    var clientRequestId = String(data.clientRequestId || '').trim();

    if (!idSiswa || itemsInput.length === 0) {
      return { ok: false, error: 'Siswa dan minimal satu bulan tagihan wajib dipilih.' };
    }

    if (clientRequestId) {
      var dup = readTable_('PEMBAYARAN_SPP').find(function (p) {
        return String(p.CLIENT_REQUEST_ID) === clientRequestId;
      });
      if (dup) return { ok: true, pembayaran: dup, duplicatePrevented: true };
    }

    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === idSiswa; });
    if (!student) return { ok: false, error: 'Siswa tidak ditemukan.' };
    var kelas = readTable_('KELAS').find(function (k) { return k.ID_KELAS === student.ID_KELAS; });

    var validatedItems = [];
    var totalNominal = 0;
    for (var i = 0; i < itemsInput.length; i++) {
      var raw = itemsInput[i];
      var nom = Math.round(Number(raw.nominal || 0));
      if (isNaN(nom) || nom <= 0) return { ok: false, error: 'Nominal pembayaran harus lebih dari 0.' };
      var bill = recalculateSppTagihan_(raw.idTagihan);
      if (!bill) return { ok: false, error: 'Tagihan SPP tidak ditemukan.' };
      if (String(bill.ID_SISWA) !== String(idSiswa)) return { ok: false, error: 'Tagihan bukan milik siswa yang dipilih.' };
      if (String(bill.AKTIF).toUpperCase() !== 'TRUE' && bill.AKTIF !== true) {
        return { ok: false, error: 'Tagihan ' + bill.BULAN_LABEL + ' sedang nonaktif.' };
      }
      if (bill.STATUS === 'DIBEBASKAN' || bill.STATUS === 'LUNAS' || Number(bill.SISA_TAGIHAN) <= 0) {
        return { ok: false, error: 'Tagihan ' + bill.BULAN_LABEL + ' sudah lunas atau dibebaskan.' };
      }
      if (nom > Number(bill.SISA_TAGIHAN)) {
        return { ok: false, error: 'Nominal melebihi sisa tagihan ' + bill.BULAN_LABEL + '.' };
      }
      validatedItems.push({
        idTagihan: bill.ID_TAGIHAN,
        periodeKey: bill.PERIODE_KEY,
        bulanLabel: bill.BULAN_LABEL,
        nominal: nom,
        sisaSebelum: Number(bill.SISA_TAGIHAN),
        sisaSesudah: Number(bill.SISA_TAGIHAN) - nom
      });
      totalNominal += nom;
    }

    var now = new Date();
    var dateKey = formatJakartaDateKey_(now);
    var noBukti = nextSppReceiptNumber_(dateKey);
    var payment = {
      ID_PEMBAYARAN: generateSitabId_('SPP'),
      NO_BUKTI: noBukti,
      TANGGAL: now.toISOString(),
      TANGGAL_KEY: dateKey,
      ID_SISWA: student.ID_SISWA,
      NIS: student.NIS,
      NAMA_SISWA: student.NAMA_LENGKAP,
      KELAS: kelas ? kelas.NAMA_KELAS : '-',
      ITEMS_JSON: JSON.stringify(validatedItems),
      TOTAL_NOMINAL: totalNominal,
      METODE: metode,
      KETERANGAN: keterangan || ('Pembayaran SPP ' + validatedItems.map(function (it) { return it.bulanLabel; }).join(', ')),
      ID_PETUGAS: session.idUser,
      NAMA_PETUGAS: session.nama,
      STATUS: 'BERHASIL',
      CANCEL_REASON: '',
      CANCELLED_BY: '',
      CANCELLED_AT: '',
      CLIENT_REQUEST_ID: clientRequestId
    };

    appendRowObject_('PEMBAYARAN_SPP', payment);
    validatedItems.forEach(function (it) { recalculateSppTagihan_(it.idTagihan); });

    writeAuditLog_(
      session.idUser,
      session.username,
      session.role,
      'PEMBAYARAN_SPP',
      'SPP',
      noBukti,
      'Pembayaran SPP ' + student.NAMA_LENGKAP + ' sebesar Rp ' + totalNominal,
      'BERHASIL'
    );
    return { ok: true, pembayaran: payment };
  } finally {
    lock.releaseLock();
  }
}

function cancelSppPayment_(session, idPembayaran, reason) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (!reason || String(reason).trim().length < 5) {
      return { ok: false, error: 'Alasan pembatalan wajib minimal 5 karakter.' };
    }
    var rows = readTable_('PEMBAYARAN_SPP');
    var p = rows.find(function (r) { return String(r.ID_PEMBAYARAN) === String(idPembayaran); });
    if (!p) return { ok: false, error: 'Pembayaran SPP tidak ditemukan.' };
    if (p.STATUS === 'DIBATALKAN') return { ok: false, error: 'Pembayaran sudah dibatalkan.' };

    updateRowById_('PEMBAYARAN_SPP', 'ID_PEMBAYARAN', idPembayaran, {
      STATUS: 'DIBATALKAN',
      CANCEL_REASON: String(reason).trim(),
      CANCELLED_BY: session.nama,
      CANCELLED_AT: new Date().toISOString()
    });

    var items = [];
    try { items = JSON.parse(p.ITEMS_JSON || '[]'); } catch (e) { items = []; }
    items.forEach(function (it) { recalculateSppTagihan_(it.idTagihan); });

    writeAuditLog_(
      session.idUser,
      session.username,
      session.role,
      'PEMBATALAN_SPP',
      'SPP',
      p.NO_BUKTI,
      'Dibatalkan. Alasan: ' + String(reason).trim(),
      'BERHASIL'
    );
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function getSppStudentSummary_(session, idSiswa) {
  if (session.role === 'SISWA' && session.studentIds.indexOf(idSiswa) === -1) {
    return { ok: false, error: 'Akses lintas siswa ditolak.' };
  }
  var bills = readTable_('TAGIHAN_SPP').filter(function (b) {
    return String(b.ID_SISWA) === String(idSiswa) && (String(b.AKTIF).toUpperCase() === 'TRUE' || b.AKTIF === true);
  });
  var payments = readTable_('PEMBAYARAN_SPP').filter(function (p) {
    return String(p.ID_SISWA) === String(idSiswa);
  });
  var totalTagihan = 0, totalPembayaran = 0, sisaTunggakan = 0;
  bills.forEach(function (b) {
    totalTagihan += Number(b.NOMINAL_TAGIHAN || 0);
    totalPembayaran += Number(b.TOTAL_DIBAYAR || 0);
    sisaTunggakan += Number(b.SISA_TAGIHAN || 0);
  });
  return {
    ok: true,
    totalTagihan: totalTagihan,
    totalPembayaran: totalPembayaran,
    sisaTunggakan: sisaTunggakan,
    tagihan: bills,
    riwayatPembayaran: payments
  };
}
