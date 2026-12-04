'use strict';

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

function isValidEmail(value) {
  const email = normalizeEmail(value);
  return (
    email.length >= 3 &&
    email.length <= 190 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function validateName(value) {
  const name = sanitizeName(value);

  if (name.length < 2 || name.length > 24) {
    return { ok: false, error: 'Use a display name between 2 and 24 characters.' };
  }

  return { ok: true, name };
}

module.exports = {
  isValidEmail,
  normalizeEmail,
  sanitizeName,
  validateName,
};
