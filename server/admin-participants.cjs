'use strict';

const { fail, uuid } = require('./checkout-common.cjs');

async function saveParticipant(db, data) {
  const { id, revision = null, lot, gender, priceCents = null, paid, isTest, rgAcknowledged } = data;
  const { status = typeof paid === 'boolean' ? (paid ? 'paid' : 'pending') : undefined } = data;
  const fields = [data.fullName, data.email ?? '', data.phone ?? '', data.partnerCode ?? ''];
  if (fields.some(field => typeof field !== 'string' || /[\x00-\x1f\x7f]/.test(field))) {
    fail(400, 'Confira os dados do participante.');
  }
  const [name, emailInput, phone, code] = fields.map(field => field.trim());
  const email = emailInput.toLowerCase();
  const partnerCode = code.toUpperCase();

  if (typeof id !== 'string' || !uuid.test(id) || (revision !== null && (
    typeof revision !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(revision) || !Number.isFinite(Date.parse(revision))
  ))) fail(400, 'Cadastro inválido. Atualize a lista e tente novamente.');
  if (name.length < 3 || name.length > 120 || phone.length > 25 || email.length > 160 ||
    (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))) fail(400, 'Confira o nome, o e-mail e o telefone.');
  if (![1, 2, 3].includes(lot) || !['mulher', 'homem'].includes(gender) ||
    !['pending', 'paid', 'refunded'].includes(status) ||
    [isTest, rgAcknowledged].some(value => typeof value !== 'boolean')) fail(400, 'Confira o lote, a categoria e o status do cadastro.');
  if (priceCents !== null && (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > 10000000)) {
    fail(400, 'Informe um valor entre R$ 0,01 e R$ 100.000,00.');
  }
  if (partnerCode && !/^[A-Z0-9_-]{3,32}$/.test(partnerCode)) fail(400, 'Confira o código de parceiro.');

  await db.request('rpc/admin_save_participant', { method: 'POST', body: {
    p_id: id, p_expected_updated_at: revision, p_name: name, p_email: email || null, p_phone: phone || null,
    p_lot: lot, p_gender: gender, p_price_cents: priceCents, p_partner_code: partnerCode || null,
    p_status: status, p_is_test: isTest, p_rg_acknowledged: rgAcknowledged
  } });
}

module.exports = { saveParticipant };
