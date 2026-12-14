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

const MAX_NAME_LENGTH = 60;

function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

function validateName(value) {
  const name = sanitizeName(value);

  if (name.length < 2 || name.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      error: `Use a display name between 2 and ${MAX_NAME_LENGTH} characters.`,
    };
  }

  return { ok: true, name };
}

module.exports = {
  isValidEmail,
  normalizeEmail,
  sanitizeName,
  validateName,
};
