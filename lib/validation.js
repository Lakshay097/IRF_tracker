// lib/validation.js
//
// Input validation utilities with strict allowlist validation
// to prevent injection attacks and ensure data integrity

import crypto from 'crypto';

// Allowlist patterns for common input types
const PATTERNS = {
  // Email: strict RFC 5322 compliant pattern
  email: /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/,
  
  // Alphanumeric with basic punctuation (for names, IDs)
  alphanumeric: /^[a-zA-Z0-9\s\-_.,@]+$/,
  
  // Request ID format (alphanumeric with hyphens)
  requestId: /^[A-Za-z0-9\-]+$/,
  
  // Employee ID (numeric)
  employeeId: /^\d+$/,
  
  // URL-safe base64 (for tokens, IDs)
  base64url: /^[A-Za-z0-9_\-]+$/,
  
  // Safe text (no HTML tags, scripts)
  safeText: /^[^<>{}"'\\]+$/,
};

// Maximum lengths for input fields
const MAX_LENGTHS = {
  email: 254,
  name: 100,
  requestId: 50,
  employeeId: 20,
  general: 1000,
};

/**
 * Validate input against allowlist pattern
 * @param {string} input - The input to validate
 * @param {string} type - The pattern type to use
 * @param {Object} options - Validation options
 * @returns {Object} - { valid: boolean, error?: string, sanitized?: string }
 */
export function validateInput(input, type = 'safeText', options = {}) {
  const { maxLength = MAX_LENGTHS[type] || MAX_LENGTHS.general, required = false } = options;
  
  // Check if required and empty
  if (required && (!input || String(input).trim() === '')) {
    return { valid: false, error: 'Field is required' };
  }
  
  // Allow empty if not required
  if (!input || String(input).trim() === '') {
    return { valid: true, sanitized: '' };
  }
  
  const strInput = String(input).trim();
  
  // Check length
  if (strInput.length > maxLength) {
    return { valid: false, error: `Input exceeds maximum length of ${maxLength}` };
  }
  
  // Check pattern
  const pattern = PATTERNS[type] || PATTERNS.safeText;
  if (!pattern.test(strInput)) {
    return { valid: false, error: `Invalid ${type} format` };
  }
  
  return { valid: true, sanitized: strInput };
}

/**
 * Validate and sanitize query parameters
 * @param {Object} query - Express request query object
 * @param {Object} schema - Validation schema { fieldName: { type, required, maxLength } }
 * @returns {Object} - { valid: boolean, errors: Object, data: Object }
 */
export function validateQuery(query, schema) {
  const errors = {};
  const data = {};
  let valid = true;
  
  for (const [field, rules] of Object.entries(schema)) {
    const result = validateInput(query[field], rules.type, {
      required: rules.required,
      maxLength: rules.maxLength
    });
    
    if (!result.valid) {
      errors[field] = result.error;
      valid = false;
    } else {
      data[field] = result.sanitized;
    }
  }
  
  return { valid, errors, data };
}

/**
 * Sanitize HTML output to prevent XSS
 * @param {string} input - Potentially unsafe input
 * @returns {string} - Sanitized output
 */
export function sanitizeHtml(input) {
  if (!input) return '';
  
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Validate that a string contains only safe characters
 * @param {string} input - Input to validate
 * @returns {boolean} - True if safe
 */
export function isSafeString(input) {
  if (!input) return true;
  // Check for common XSS patterns
  const dangerousPatterns = [
    /<script/i,
    /javascript:/i,
    /on\w+\s*=/i,
    /<iframe/i,
    /<object/i,
    /<embed/i,
    /data:/i,
  ];
  
  return !dangerousPatterns.some(pattern => pattern.test(input));
}

/**
 * Generate a secure random token
 * @param {number} bytes - Number of bytes (default 32 = 256 bits)
 * @returns {string} - Base64url encoded token
 */
export function generateSecureToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Validate session token format
 * @param {string} token - Token to validate
 * @returns {boolean} - True if valid format
 */
export function validateTokenFormat(token) {
  if (!token || typeof token !== 'string') return false;
  // Base64url should be at least 22 chars for 128 bits
  if (token.length < 22) return false;
  return PATTERNS.base64url.test(token);
}
