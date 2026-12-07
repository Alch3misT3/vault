'use strict';
// Two small files in Vault's data folder that hold nothing secret: settings.json and update.log.

const fs = require('fs');
const path = require('path');

module.exports = function createAppData({ dir }) {
  const settings = () => path.join(dir(), 'settings.json');
  const prefs = () => { try { return JSON.parse(fs.readFileSync(settings(), 'utf8')); } catch { return {}; } };
  const setPref = (key, value) => { try { fs.writeFileSync(settings(), JSON.stringify({ ...prefs(), [key]: value })); } catch {} };

  // Fixed messages and error codes only: no passwords, accounts or vault data ever go here.
  const log = (msg) => { try { fs.appendFileSync(path.join(dir(), 'update.log'), new Date().toISOString() + '  ' + msg + '\n'); } catch {} };
  // logger('mail')('check failed') writes "[mail] check failed"
  const logger = (part) => (msg) => log(`[${part}] ${msg}`);

  return { prefs, setPref, log, logger };
};
