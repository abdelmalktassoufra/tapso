'use strict';

/** Express role guard; authentication is established before protected routes. */
function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles);
  return function roleGuard(req, res, next) {
    if (!req.role) return res.status(401).send('Authentication required');
    if (!allowed.has(req.role)) return res.status(403).send('Forbidden');
    return next();
  };
}

/** Customers are restricted to their one assigned profile; Admin/Staff retain global profile access. */
function canAccessProfile(role, resourceProfileId, sessionProfileId) {
  if (role !== 'customer') return true;
  return resourceProfileId != null && sessionProfileId != null
    && String(resourceProfileId) === String(sessionProfileId);
}

module.exports = { requireRole, canAccessProfile };
