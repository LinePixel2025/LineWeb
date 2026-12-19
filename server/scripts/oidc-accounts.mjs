// Example service database, independent of LineWeb. Node.js 22.13+.
import { DatabaseSync } from 'node:sqlite'

export function openAccounts(path) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY, display_name TEXT NOT NULL, notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS identities (
      issuer TEXT NOT NULL, subject TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id),
      PRIMARY KEY (issuer, subject), UNIQUE (issuer, account_id)
    );
  `)
  const find = db.prepare('SELECT a.* FROM accounts a JOIN identities i ON a.id=i.account_id WHERE i.issuer=? AND i.subject=?')
  const insert = db.prepare('INSERT INTO accounts(display_name,notes) VALUES (?,?) RETURNING *')
  const lookup = db.prepare('SELECT * FROM accounts WHERE id=?')
  const link = db.prepare('INSERT INTO identities(issuer,subject,account_id) VALUES (?,?,?)')

  // Call only after OIDC validation. verifiedId must come from the local reauthentication flow.
  function resolve(identity, policy, verifiedId) {
    const { iss, sub, preferred_username } = identity
    if (!iss || !sub) throw new Error('Missing identity')
    db.exec('BEGIN IMMEDIATE')
    try {
      let account = find.get(iss, sub)
      if (policy === 'bind') {
        if (!Number.isSafeInteger(verifiedId) || !lookup.get(verifiedId)) throw new Error('Reauthentication required')
        if (account && account.id !== verifiedId) throw new Error('Identity already linked')
        if (!account) {
          link.run(iss, sub, verifiedId)
          account = lookup.get(verifiedId)
        }
      } else if (policy === 'create' && !account) {
        account = insert.get(preferred_username || sub, '')
        link.run(iss, sub, account.id)
      } else if (policy !== 'create' && policy !== 'linked') {
        throw new Error('Unknown account policy')
      }
      if (!account) throw new Error('No linked account')
      db.exec('COMMIT')
      return account
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  return {
    resolve,
    createLocal: (name, notes) => insert.get(name, notes),
    close: () => db.close(),
  }
}
