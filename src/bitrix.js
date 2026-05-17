import axios from 'axios';
import { config } from './config.js';

/**
 * Updates a lead in Bitrix24 CRM
 * @param {{ leadId: string, fields: object }} options
 * @returns {Promise<{ success: boolean, data?: any, error?: string }>}
 */
export async function updateLead({ leadId, fields }) {
  const baseUrl = config.bitrix.baseUrl;
  
  if (!baseUrl) {
    console.error('BITRIX_BASE_URL is not configured');
    return { success: false, error: 'Bitrix base URL not configured' };
  }

  // Validate leadId
  if (!leadId || typeof leadId !== 'string') {
    return { success: false, error: 'Invalid leadId' };
  }

  try {
    // Bitrix24 REST API endpoint for updating leads
    const url = `${baseUrl}/crm.lead.update.json`;
    
    const response = await axios.post(url, {
      id: leadId,
      fields: fields,
    }, {
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (response.data && response.data.result === true) {
      console.log(`Lead ${leadId} updated successfully`);
      return { success: true, data: response.data };
    } else if (response.data && response.data.error) {
      console.error(`Bitrix API error: ${response.data.error}`);
      return { 
        success: false, 
        error: response.data.error_description || response.data.error 
      };
    } else {
      return { success: true, data: response.data };
    }
  } catch (error) {
    console.error({ err: error }, 'Failed to update lead in Bitrix');
    
    // Handle specific error types
    if (error.code === 'ECONNREFUSED') {
      return { success: false, error: 'Cannot connect to Bitrix24' };
    }
    if (error.code === 'ETIMEDOUT') {
      return { success: false, error: 'Bitrix24 request timed out' };
    }
    
    return { 
      success: false, 
      error: error.response?.data?.error_description || error.message 
    };
  }
}

/**
 * Gets a lead from Bitrix24 CRM
 * @param {string} leadId 
 * @returns {Promise<{ success: boolean, data?: any, error?: string }>}
 */
export async function getLead(leadId) {
  const baseUrl = config.bitrix.baseUrl;
  
  if (!baseUrl) {
    return { success: false, error: 'Bitrix base URL not configured' };
  }

  try {
    const url = `${baseUrl}/crm.lead.get.json`;
    
    const response = await axios.post(url, {
      id: leadId,
    }, {
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (response.data && response.data.result) {
      return { success: true, data: response.data.result };
    } else if (response.data && response.data.error) {
      return { 
        success: false, 
        error: response.data.error_description || response.data.error 
      };
    } else {
      return { success: false, error: 'Lead not found' };
    }
  } catch (error) {
    console.error({ err: error }, 'Failed to get lead from Bitrix');
    return { 
      success: false, 
      error: error.message 
    };
  }
}

/**
 * Adds a comment/activity to a lead
 * @param {{ leadId: string, comment: string }} options
 * @returns {Promise<{ success: boolean, data?: any, error?: string }>}
 */
export async function addLeadComment({ leadId, comment }) {
  return updateLead({
    leadId,
    fields: {
      COMMENTS: comment,
    },
  });
}

/**
 * Validates Bitrix configuration
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateConfig() {
  if (!config.bitrix.baseUrl) {
    return { valid: false, error: 'BITRIX_BASE_URL is required' };
  }
  
  try {
    new URL(config.bitrix.baseUrl);
  } catch {
    return { valid: false, error: 'BITRIX_BASE_URL must be a valid URL' };
  }
  
  return { valid: true };
}
