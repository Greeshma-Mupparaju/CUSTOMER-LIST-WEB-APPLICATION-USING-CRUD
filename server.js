// server.js
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const { check, validationResult } = require('express-validator');
const cors = require('cors');
const morgan = require('morgan');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// ---------- DB helper ----------
const db = new sqlite3.Database('./customers.db');

function runAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}
function allAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}
function getAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

// ---------- Initialize table ----------
(async () => {
  await runAsync(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fullName TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT,
      address TEXT,
      createdAt TEXT NOT NULL
    );
  `);

  // optional: seed sample rows if table empty
  const r = await getAsync('SELECT COUNT(1) as c FROM customers');
  if (r && r.c === 0) {
    const now = new Date().toISOString();
    await runAsync(
      `INSERT INTO customers (fullName, email, phone, address, createdAt) VALUES
        (?,?,?,?,?),(?,?,?,?,?),(?,?,?,?,?)`,
      [
        'Alice Johnson', 'alice@example.com', '9876543210', '12 Park Street, City', now,
        'Bob Kumar', 'bob@example.com', '9123456780', '45 Lake View, City', now,
        'Carol Smith', 'carol@example.com', '9988776655', '9 Hill Road, City', now
      ]
    );
    console.log('Seeded sample customers');
  }
})().catch(console.error);

// ---------- Validation ----------
const customerChecks = [
  check('fullName').trim().notEmpty().withMessage('Full name is required'),
  check('email').trim().isEmail().withMessage('Valid email required'),
  check('phone')
    .optional({ checkFalsy: true })
    .isLength({ min: 7, max: 15 })
    .withMessage('Phone length must be between 7 and 15'),
];

// ---------- Routes ----------

// GET /customers? page, limit, search, sortBy, order
app.get('/customers', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || 1));
    const limit = Math.min(100, parseInt(req.query.limit || 10));
    const offset = (page - 1) * limit;
    const search = (req.query.search || '').trim();
    const sortByAllow = ['fullName', 'email', 'createdAt', 'id'];
    const sortBy = sortByAllow.includes(req.query.sortBy) ? req.query.sortBy : 'createdAt';
    const order = (req.query.order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const like = `%${search}%`;
    const countSQL = `
      SELECT COUNT(*) as count FROM customers
      WHERE fullName LIKE ? OR email LIKE ? OR phone LIKE ?
    `;
    const totalRow = await getAsync(countSQL, [like, like, like]);
    const total = totalRow ? totalRow.count : 0;

    const selectSQL = `
      SELECT id, fullName, email, phone, address, createdAt
      FROM customers
      WHERE fullName LIKE ? OR email LIKE ? OR phone LIKE ?
      ORDER BY ${sortBy} ${order}
      LIMIT ? OFFSET ?
    `;
    const rows = await allAsync(selectSQL, [like, like, like, limit, offset]);

    res.json({
      data: rows,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

// GET /customers/:id
app.get('/customers/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const row = await getAsync('SELECT * FROM customers WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Customer not found' });
    res.json(row);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch customer' });
  }
});

// POST /customers
app.post('/customers', customerChecks, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

  try {
    const { fullName, email, phone = '', address = '' } = req.body;
    const createdAt = new Date().toISOString();
    const result = await runAsync(
      `INSERT INTO customers (fullName, email, phone, address, createdAt) VALUES (?,?,?,?,?)`,
      [fullName, email, phone, address, createdAt]
    );
    const created = await getAsync('SELECT * FROM customers WHERE id = ?', [result.lastID]);
    res.status(201).json(created);
  } catch (err) {
    console.error(err);
    if (err && err.message && err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Email already exists' });
    }
    res.status(500).json({ error: 'Failed to create customer' });
  }
});

// PUT /customers/:id
app.put('/customers/:id', customerChecks, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

  try {
    const id = req.params.id;
    const row = await getAsync('SELECT * FROM customers WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Customer not found' });

    const { fullName, email, phone = '', address = '' } = req.body;
    const result = await runAsync(
      `UPDATE customers SET fullName = ?, email = ?, phone = ?, address = ? WHERE id = ?`,
      [fullName, email, phone, address, id]
    );
    const updated = await getAsync('SELECT * FROM customers WHERE id = ?', [id]);
    res.json(updated);
  } catch (err) {
    console.error(err);
    if (err && err.message && err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Email already exists' });
    }
    res.status(500).json({ error: 'Failed to update customer' });
  }
});

// DELETE /customers/:id
app.delete('/customers/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const row = await getAsync('SELECT id FROM customers WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Customer not found' });
    await runAsync('DELETE FROM customers WHERE id = ?', [id]);
    res.json({ success: true, message: 'Customer deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete customer' });
  }
});

// Generic error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Server error' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
