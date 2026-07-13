// lib/security-logger.js
//
// Centralized security event logging for monitoring suspicious activities
// Logs follow a structured format for SIEM integration

const SECURITY_EVENTS = {
  SESSION_HIJACK_ATTEMPT: 'SESSION_HIJACK_ATTEMPT',
  ACCOUNT_LOCKOUT: 'ACCOUNT_LOCKOUT',
  CONCURRENT_SESSION_INVALIDATED: 'CONCURRENT_SESSION_INVALIDATED',
  FAILED_AUTHENTICATION: 'FAILED_AUTHENTICATION',
  SUSPICIOUS_QUERY: 'SUSPICIOUS_QUERY',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  DEVICE_FINGERPRINT_MISMATCH: 'DEVICE_FINGERPRINT_MISMATCH',
  VALIDATION_FAILURE: 'VALIDATION_FAILURE',
};

/**
 * Log a security event with structured data
 * @param {string} eventType - Type of security event
 * @param {Object} details - Event details
 * @param {Object} req - Express request object (optional)
 */
export function logSecurityEvent(eventType, details = {}, req = null) {
  const timestamp = new Date().toISOString();
  const logEntry = {
    timestamp,
    eventType,
    severity: getSeverity(eventType),
    ...details,
  };

  // Add request context if available
  if (req) {
    logEntry.ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 
                  req.headers['x-real-ip'] || 
                  req.ip || 
                  'unknown';
    logEntry.userAgent = req.headers['user-agent'] || 'unknown';
    logEntry.path = req.path || 'unknown';
    logEntry.method = req.method || 'unknown';
  }

  // Log to console with appropriate level
  const logMessage = `[SECURITY] ${eventType}: ${JSON.stringify(logEntry)}`;
  
  switch (logEntry.severity) {
    case 'critical':
      console.error(logMessage);
      break;
    case 'high':
      console.warn(logMessage);
      break;
    case 'medium':
      console.log(logMessage);
      break;
    default:
      console.log(logMessage);
  }
}

/**
 * Get severity level for event type
 * @param {string} eventType - Event type
 * @returns {string} - Severity level
 */
function getSeverity(eventType) {
  const criticalEvents = [
    SECURITY_EVENTS.SESSION_HIJACK_ATTEMPT,
    SECURITY_EVENTS.ACCOUNT_LOCKOUT,
  ];
  
  const highEvents = [
    SECURITY_EVENTS.CONCURRENT_SESSION_INVALIDATED,
    SECURITY_EVENTS.DEVICE_FINGERPRINT_MISMATCH,
  ];
  
  const mediumEvents = [
    SECURITY_EVENTS.FAILED_AUTHENTICATION,
    SECURITY_EVENTS.RATE_LIMIT_EXCEEDED,
    SECURITY_EVENTS.VALIDATION_FAILURE,
  ];

  if (criticalEvents.includes(eventType)) return 'critical';
  if (highEvents.includes(eventType)) return 'high';
  if (mediumEvents.includes(eventType)) return 'medium';
  return 'low';
}

/**
 * Log session hijacking attempt
 * @param {string} sessionId - Session ID
 * @param {Object} req - Request object
 */
export function logSessionHijackAttempt(sessionId, req) {
  logSecurityEvent(SECURITY_EVENTS.SESSION_HIJACK_ATTEMPT, {
    sessionId,
    description: 'Device fingerprint mismatch detected - possible session hijacking attempt',
  }, req);
}

/**
 * Log account lockout
 * @param {string} email - Email address
 * @param {number} attempts - Number of failed attempts
 * @param {Object} req - Request object
 */
export function logAccountLockout(email, attempts, req) {
  logSecurityEvent(SECURITY_EVENTS.ACCOUNT_LOCKOUT, {
    email,
    attempts,
    description: `Account locked after ${attempts} failed authentication attempts`,
  }, req);
}

/**
 * Log concurrent session invalidation
 * @param {string} email - Email address
 * @param {string} invalidatedSessionId - Session ID that was invalidated
 * @param {Object} req - Request object
 */
export function logConcurrentSessionInvalidation(email, invalidatedSessionId, req) {
  logSecurityEvent(SECURITY_EVENTS.CONCURRENT_SESSION_INVALIDATED, {
    email,
    invalidatedSessionId,
    description: 'Concurrent session invalidated due to max session limit',
  }, req);
}

/**
 * Log failed authentication
 * @param {string} reason - Failure reason
 * @param {Object} req - Request object
 */
export function logFailedAuthentication(reason, req) {
  logSecurityEvent(SECURITY_EVENTS.FAILED_AUTHENTICATION, {
    reason,
    description: 'Authentication attempt failed',
  }, req);
}

/**
 * Log suspicious query pattern
 * @param {string} query - Query parameter
 * @param {string} reason - Reason for suspicion
 * @param {Object} req - Request object
 */
export function logSuspiciousQuery(query, reason, req) {
  logSecurityEvent(SECURITY_EVENTS.SUSPICIOUS_QUERY, {
    query,
    reason,
    description: 'Suspicious query pattern detected',
  }, req);
}

/**
 * Log rate limit exceeded
 * @param {string} endpoint - Endpoint path
 * @param {number} limit - Rate limit
 * @param {Object} req - Request object
 */
export function logRateLimitExceeded(endpoint, limit, req) {
  logSecurityEvent(SECURITY_EVENTS.RATE_LIMIT_EXCEEDED, {
    endpoint,
    limit,
    description: `Rate limit exceeded for ${endpoint}`,
  }, req);
}

/**
 * Log validation failure
 * @param {Object} errors - Validation errors
 * @param {Object} req - Request object
 */
export function logValidationFailure(errors, req) {
  logSecurityEvent(SECURITY_EVENTS.VALIDATION_FAILURE, {
    errors,
    description: 'Input validation failed',
  }, req);
}

export { SECURITY_EVENTS };
