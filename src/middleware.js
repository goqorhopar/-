import { config } from './config.js';

/**
 * Request validation middleware
 */
export function validateRequest(req, res, next) {
  const contentType = req.headers['content-type'];
  
  if (!contentType || !contentType.includes('application/json')) {
    return res.status(400).json({ 
      success: false, 
      error: 'Content-Type must be application/json' 
    });
  }
  
  next();
}

/**
 * Rate limiting middleware (simple in-memory implementation)
 */
const rateLimitStore = new Map();

export function rateLimit(options = {}) {
  const {
    windowMs = 60000, // 1 minute
    max = 10, // 10 requests per window
    message = 'Too many requests, please try again later',
  } = options;

  return (req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    const now = Date.now();
    
    if (!rateLimitStore.has(ip)) {
      rateLimitStore.set(ip, { count: 1, resetTime: now + windowMs });
      return next();
    }
    
    const record = rateLimitStore.get(ip);
    
    if (now > record.resetTime) {
      record.count = 1;
      record.resetTime = now + windowMs;
      return next();
    }
    
    if (record.count >= max) {
      return res.status(429).json({ 
        success: false, 
        error: message,
        retryAfter: Math.ceil((record.resetTime - now) / 1000)
      });
    }
    
    record.count++;
    next();
  };
}

/**
 * Error handling middleware
 */
export function errorHandler(err, req, res, next) {
  console.error('[ErrorHandler]', err);
  
  // Don't leak error details in production
  const isDev = process.env.NODE_ENV === 'development';
  
  res.status(err.status || 500).json({
    success: false,
    error: isDev ? err.message : 'Internal server error',
    ...(isDev && { stack: err.stack })
  });
}

/**
 * Not found middleware
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: `Route ${req.method} ${req.path} not found`
  });
}

/**
 * API key authentication middleware (optional)
 */
export function requireApiKey(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  
  if (!apiKey) {
    return res.status(401).json({ 
      success: false, 
      error: 'API key required' 
    });
  }
  
  // Check against environment variable if set
  const expectedKey = process.env.API_KEY;
  
  if (expectedKey && apiKey !== expectedKey) {
    return res.status(403).json({ 
      success: false, 
      error: 'Invalid API key' 
    });
  }
  
  next();
}

/**
 * Timeout middleware for long-running operations
 */
export function timeout(ms = 30000) {
  return (req, res, next) => {
    const timeoutId = setTimeout(() => {
      if (!res.headersSent) {
        res.status(408).json({
          success: false,
          error: 'Request timeout'
        });
      }
    }, ms);
    
    // Clear timeout when response finishes
    res.on('finish', () => clearTimeout(timeoutId));
    res.on('close', () => clearTimeout(timeoutId));
    
    next();
  };
}
