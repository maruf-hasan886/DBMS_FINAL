require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const mysql = require('mysql2/promise');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// MySQL connection pool using environment variables
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'localhost',
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'iwt_hall',
  port: process.env.MYSQL_PORT ? Number(process.env.MYSQL_PORT) : 3306,
  waitForConnections: true,
  connectionLimit: 10,
});

// Serve static files from project root
app.use(express.static(path.join(__dirname)));

async function createTables() {
  // create database if not exists (for users who provided only root credentials)
  try {
    const conn = await mysql.createConnection({
      host: process.env.MYSQL_HOST || 'localhost',
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      port: process.env.MYSQL_PORT ? Number(process.env.MYSQL_PORT) : 3306,
    });
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${process.env.MYSQL_DATABASE || 'iwt_hall'}\``);
    await conn.end();
  } catch (err) {
    console.warn('Could not ensure database exists automatically:', err.message);
  }

  // Drop old tables if they exist (for migration)
  try {
    await pool.query('DROP TABLE IF EXISTS rooms');
    await pool.query('DROP TABLE IF EXISTS room_details');
  } catch (err) {
    console.warn('Could not drop old tables:', err.message);
  }

  // tables
  const users = `
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      fullName VARCHAR(255),
      studentId VARCHAR(100) UNIQUE,
      email VARCHAR(255),
      phone VARCHAR(50),
      password VARCHAR(255),
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
  `;

  const payments = `
    CREATE TABLE IF NOT EXISTS payments (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      studentId VARCHAR(100),
      amount DECIMAL(10,2),
      method VARCHAR(100),
      date DATETIME,
      status VARCHAR(50)
    ) ENGINE=InnoDB;
  `;

  const room_details = `
    CREATE TABLE IF NOT EXISTS room_details (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      room_number VARCHAR(100) UNIQUE,
      room_type VARCHAR(50),
      capacity INT,
      students_allocated INT DEFAULT 0,
      status VARCHAR(50) DEFAULT 'available',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
  `;

  const rooms = `
    CREATE TABLE IF NOT EXISTS rooms (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(255),
      studentId VARCHAR(100),
      room_number VARCHAR(100),
      allocated_date DATETIME,
      FOREIGN KEY (room_number) REFERENCES room_details(room_number) ON UPDATE CASCADE
    ) ENGINE=InnoDB;
  `;

  const notices = `
    CREATE TABLE IF NOT EXISTS notices (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      title VARCHAR(255),
      category VARCHAR(100),
      description TEXT,
      expiry DATE,
      date DATETIME
    ) ENGINE=InnoDB;
  `;

  const bookings = `
    CREATE TABLE IF NOT EXISTS bookings (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      facility VARCHAR(255),
      name VARCHAR(255),
      studentId VARCHAR(100),
      date DATE,
      timeSlot VARCHAR(100),
      purpose TEXT,
      participants INT,
      status VARCHAR(50),
      createdAt DATETIME
    ) ENGINE=InnoDB;
  `;

  const complaints = `
    CREATE TABLE IF NOT EXISTS complaints (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      studentName VARCHAR(255),
      studentId VARCHAR(100),
      type VARCHAR(100),
      description TEXT,
      status VARCHAR(50),
      date DATETIME
    ) ENGINE=InnoDB;
  `;

  const meals = `
    CREATE TABLE IF NOT EXISTS meals (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      studentName VARCHAR(255),
      studentId VARCHAR(100),
      mealType VARCHAR(255),
      date DATE,
      price DECIMAL(10,2),
      status VARCHAR(50),
      dateCreated DATETIME
    ) ENGINE=InnoDB;
  `;
const events = `
  CREATE TABLE IF NOT EXISTS events (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    title VARCHAR(255),
    description TEXT,
    date DATE,
    location VARCHAR(255),
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB;
`;


  const stmts = [users, payments, room_details, rooms, notices, bookings, complaints, meals, events];
  for (const s of stmts) {
    await pool.query(s);
  }
  
  // Initialize default rooms if they don't exist
  try {
    const [existing] = await pool.query('SELECT COUNT(*) as count FROM room_details');
    if (existing[0].count === 0) {
      const defaultRooms = [
        ['101', 'Single', 1],
        ['102', 'Single', 1],
        ['201', 'Double', 2],
        ['202', 'Double', 2],
        ['301', 'Triple', 3],
        ['302', 'Triple', 3],
        ['303', 'Triple', 3],
        ['401', 'Quad', 4],
        ['402', 'Quad', 4]
      ];
      for (const [roomNum, type, cap] of defaultRooms) {
        await pool.query('INSERT INTO room_details (room_number, room_type, capacity, students_allocated, status) VALUES (?,?,?,?,?)', [roomNum, type, cap, 0, 'available']);
      }
      console.log('Default rooms initialized');
    }
  } catch (err) {
    console.error('Error initializing rooms:', err);
  }

  // Initialize some sample events if none exist
  try {
    const [evtCount] = await pool.query('SELECT COUNT(*) as count FROM events');
    if (evtCount[0].count === 0) {
      const defaultEvents = [
        ['Cultural Night', 'An evening of music and dance performances', '2026-03-20', 'Main Auditorium'],
        ['Sports Day', 'Inter-hostel sports competitions', '2026-04-05', 'Sports Ground'],
        ['Debate Competition', 'Inter-department debate contest', '2026-04-12', 'Conference Hall']
      ];
      for (const [title, desc, date, loc] of defaultEvents) {
        await pool.query('INSERT INTO events (title, description, date, location) VALUES (?,?,?,?)', [title, desc, date, loc]);
      }
      console.log('Default events initialized');
    }
  } catch (err) {
    console.error('Error initializing events:', err);
  }
}

// initialize tables
createTables().catch(err => console.error('Error creating tables:', err));

// --- API endpoints using MySQL ---

app.post('/api/register', async (req, res) => {
  const { fullName, studentId, email, phone, password } = req.body;
  if (!studentId || !password) return res.status(400).json({ message: 'studentId and password required' });
  try {
    const [existing] = await pool.query('SELECT id FROM users WHERE studentId = ?', [studentId]);
    if (existing.length) return res.status(409).json({ message: 'Student ID already registered' });
    const [result] = await pool.query('INSERT INTO users (fullName, studentId, email, phone, password) VALUES (?,?,?,?,?)', [fullName, studentId, email, phone, password]);
    res.json({ message: 'Registered', user: { id: result.insertId, studentId, fullName } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/login', async (req, res) => {
  const { studentId, password } = req.body;
  try {
    const [rows] = await pool.query('SELECT id, fullName, studentId FROM users WHERE studentId = ? AND password = ?', [studentId, password]);
    if (!rows.length) return res.status(401).json({ message: 'Invalid credentials' });
    res.json({ message: 'Login successful', user: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/pay', async (req, res) => {
  const { studentId, amount, method } = req.body;
  if (!studentId || !amount) return res.status(400).json({ message: 'Missing fields' });
  try {
    const date = new Date();
    const [result] = await pool.query('INSERT INTO payments (studentId, amount, method, date, status) VALUES (?,?,?,?,?)', [studentId, Number(amount), method, date, 'Completed']);
    const [rows] = await pool.query('SELECT * FROM payments WHERE id = ?', [result.insertId]);
    res.json({ message: 'Payment recorded', payment: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/allocate-room', async (req, res) => {
  const { name, studentId, room_number } = req.body;
  if (!studentId || !room_number) return res.status(400).json({ message: 'Missing fields: studentId and room_number required' });
  try {
    // Get room details
    const [roomData] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [room_number]);
    if (!roomData.length) return res.status(404).json({ message: 'Room not found' });
    
    const room = roomData[0];
    
    // Check if room is full
    if (room.students_allocated >= room.capacity) {
      return res.status(400).json({ message: `Room ${room_number} is full (occupied)` });
    }
    
    // Check if student is already allocated to a room
    const [existingAlloc] = await pool.query('SELECT * FROM rooms WHERE studentId = ?', [studentId]);
    if (existingAlloc.length) {
      return res.status(400).json({ message: 'Student already allocated to a room' });
    }
    
    // Allocate student to room
    const allocated_date = new Date();
    const [result] = await pool.query('INSERT INTO rooms (name, studentId, room_number, allocated_date) VALUES (?,?,?,?)', [name, studentId, room_number, allocated_date]);
    
    // Update room_details: increment students_allocated
    let newAllocatedCount = room.students_allocated + 1;
    let newStatus = 'available';
    if (newAllocatedCount >= room.capacity) {
      newStatus = 'occupied';
    }
    await pool.query('UPDATE room_details SET students_allocated = ?, status = ? WHERE room_number = ?', [newAllocatedCount, newStatus, room_number]);
    
    // Get updated room details
    const [updatedRoom] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [room_number]);
    const [allocation] = await pool.query('SELECT * FROM rooms WHERE id = ?', [result.insertId]);
    
    res.json({ 
      message: 'Room allocated successfully', 
      allocation: allocation[0],
      room: updatedRoom[0]
    });
  } catch (err) {
    console.error('Error allocating room:', err);
    res.status(500).json({ message: 'Server error: ' + err.message });
  }
});

app.get('/api/rooms', async (req, res) => {
  try {
    const [rooms] = await pool.query('SELECT * FROM room_details ORDER BY room_number');
    res.json({ rooms });
  } catch (err) {
    console.error('Error fetching rooms:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/room-allocations', async (req, res) => {
  try {
    const [allocations] = await pool.query('SELECT * FROM rooms ORDER BY room_number');
    res.json({ allocations });
  } catch (err) {
    console.error('Error fetching allocations:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.put('/api/change-room', async (req, res) => {
  const { allocationId, newRoomNumber } = req.body;
  if (!allocationId || !newRoomNumber) return res.status(400).json({ message: 'Missing fields: allocationId and newRoomNumber required' });
  
  try {
    // Get current allocation
    const [currentAlloc] = await pool.query('SELECT * FROM rooms WHERE id = ?', [allocationId]);
    if (!currentAlloc.length) return res.status(404).json({ message: 'Allocation not found' });
    
    const allocation = currentAlloc[0];
    const oldRoomNumber = allocation.room_number;
    
    // Check if new room exists and is not full
    const [newRoomData] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [newRoomNumber]);
    if (!newRoomData.length) return res.status(404).json({ message: 'New room not found' });
    
    const newRoom = newRoomData[0];
    if (newRoom.students_allocated >= newRoom.capacity) {
      return res.status(400).json({ message: `Room ${newRoomNumber} is full (occupied)` });
    }
    
    // Get old room details
    const [oldRoomData] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [oldRoomNumber]);
    if (!oldRoomData.length) return res.status(404).json({ message: 'Old room not found' });
    
    const oldRoom = oldRoomData[0];
    
    // Update rooms table - change student to new room
    await pool.query('UPDATE rooms SET room_number = ?, allocated_date = NOW() WHERE id = ?', [newRoomNumber, allocationId]);
    
    // Update old room details - decrease students_allocated
    const oldRoomNewCount = Math.max(0, oldRoom.students_allocated - 1);
    const oldRoomNewStatus = oldRoomNewCount < oldRoom.capacity ? 'available' : 'occupied';
    await pool.query('UPDATE room_details SET students_allocated = ?, status = ? WHERE room_number = ?', [oldRoomNewCount, oldRoomNewStatus, oldRoomNumber]);
    
    // Update new room details - increase students_allocated
    const newRoomNewCount = newRoom.students_allocated + 1;
    const newRoomNewStatus = newRoomNewCount >= newRoom.capacity ? 'occupied' : 'available';
    await pool.query('UPDATE room_details SET students_allocated = ?, status = ? WHERE room_number = ?', [newRoomNewCount, newRoomNewStatus, newRoomNumber]);
    
    // Get updated data
    const [updatedAlloc] = await pool.query('SELECT * FROM rooms WHERE id = ?', [allocationId]);
    const [updatedOldRoom] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [oldRoomNumber]);
    const [updatedNewRoom] = await pool.query('SELECT * FROM room_details WHERE room_number = ?', [newRoomNumber]);
    
    res.json({
      message: `Room changed successfully from ${oldRoomNumber} to ${newRoomNumber}`,
      allocation: updatedAlloc[0],
      oldRoom: updatedOldRoom[0],
      newRoom: updatedNewRoom[0]
    });
  } catch (err) {
    console.error('Error changing room:', err);
    res.status(500).json({ message: 'Server error: ' + err.message });
  }
});

app.get('/api/notices', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM notices ORDER BY date DESC');
    res.json({ notices: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/notices', async (req, res) => {
  const { title, category, description, expiry } = req.body;
  if (!title || !category) return res.status(400).json({ message: 'Missing fields' });
  try {
    const date = new Date();
    const [result] = await pool.query('INSERT INTO notices (title, category, description, expiry, date) VALUES (?,?,?,?,?)', [title, category, description, expiry || null, date]);
    const [rows] = await pool.query('SELECT * FROM notices WHERE id = ?', [result.insertId]);
    res.json({ message: 'Notice posted', notice: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update notice by ID
app.put('/api/notices/:id', async (req, res) => {
  const id = req.params.id;
  let { title, category, description, expiry } = req.body;
  console.log('UPDATE request:', { id, title, category, description, expiry });
  if (!title || !category) return res.status(400).json({ message: 'Missing fields: title or category' });
  try {
    // Extract just the date part (YYYY-MM-DD) from expiry if it's a datetime string
    if (expiry && typeof expiry === 'string') {
      expiry = expiry.split('T')[0]; // Get YYYY-MM-DD part
    }
    const [result] = await pool.query('UPDATE notices SET title=?, category=?, description=?, expiry=? WHERE id=?', [title, category, description, expiry || null, id]);
    console.log('Update result:', result);
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Notice not found with id: ' + id });
    const [rows] = await pool.query('SELECT * FROM notices WHERE id = ?', [id]);
    res.json({ message: 'Notice updated', notice: rows[0] });
  } catch (err) {
    console.error('Update error:', err);
    res.status(500).json({ message: 'Server error: ' + err.message });
  }
});

// Delete notice by ID
app.delete('/api/notices/:id', async (req, res) => {
  const id = req.params.id;
  try {
    const [result] = await pool.query('DELETE FROM notices WHERE id = ?', [id]);
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Notice not found' });
    res.json({ message: 'Notice deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/book', async (req, res) => {
  const { facility, name, studentId, date, timeSlot, purpose, participants } = req.body;
  if (!facility || !name || !studentId || !date) return res.status(400).json({ message: 'Missing fields' });
  try {
    const createdAt = new Date();
    const [result] = await pool.query('INSERT INTO bookings (facility, name, studentId, date, timeSlot, purpose, participants, status, createdAt) VALUES (?,?,?,?,?,?,?,?,?)', [facility, name, studentId, date, timeSlot, purpose, participants ? Number(participants) : null, 'Pending', createdAt]);
    const [rows] = await pool.query('SELECT * FROM bookings WHERE id = ?', [result.insertId]);
    res.json({ message: 'Booking submitted', booking: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/bookings', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM bookings ORDER BY createdAt DESC');
    res.json({ bookings: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});


app.post('/api/complaint', async (req, res) => {
  const { studentName, studentId, type, description } = req.body;
  if (!studentName || !studentId || !type || !description) return res.status(400).json({ message: 'Missing fields' });
  try {
    const date = new Date();
    const [result] = await pool.query('INSERT INTO complaints (studentName, studentId, type, description, status, date) VALUES (?,?,?,?,?,?)', [studentName, studentId, type, description, 'Pending', date]);
    const [rows] = await pool.query('SELECT * FROM complaints WHERE id = ?', [result.insertId]);
    res.json({ message: 'Complaint submitted', complaint: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Delete complaint by ID
app.delete('/api/complaint/:id', async (req, res) => {
  const id = req.params.id;
  try {
    const [result] = await pool.query('DELETE FROM complaints WHERE id = ?', [id]);
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Complaint not found' });
    res.json({ message: 'Complaint deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});


app.post('/api/meal-order', async (req, res) => {
  const { studentName, studentId, mealType, date, price } = req.body;
  if (!studentId || !mealType || !date) return res.status(400).json({ message: 'Missing fields' });
  try {
    const dateCreated = new Date();
    const [result] = await pool.query('INSERT INTO meals (studentName, studentId, mealType, date, price, status, dateCreated) VALUES (?,?,?,?,?,?,?)', [studentName, studentId, mealType, date, price ? Number(price) : null, 'Booked', dateCreated]);
    const [rows] = await pool.query('SELECT * FROM meals WHERE id = ?', [result.insertId]);
    res.json({ message: 'Meal booked', order: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Delete meal booking by ID
app.delete('/api/meal-order/:id', async (req, res) => {
  const id = req.params.id;
  try {
    const [result] = await pool.query('DELETE FROM meals WHERE id = ?', [id]);
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Meal booking not found' });
    res.json({ message: 'Meal booking deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/data', async (req, res) => {
  try {
    const [users] = await pool.query('SELECT * FROM users');
    const [payments] = await pool.query('SELECT * FROM payments');
    const [rooms] = await pool.query('SELECT * FROM rooms');
    const [notices] = await pool.query('SELECT * FROM notices');
    const [bookings] = await pool.query('SELECT * FROM bookings');
    const [complaints] = await pool.query('SELECT * FROM complaints');
    const [meals] = await pool.query('SELECT * FROM meals');
    res.json({ users, payments, rooms, notices, bookings, complaints, meals });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

app.listen(PORT, () => console.log(`Server running: http://localhost:${PORT}`));
