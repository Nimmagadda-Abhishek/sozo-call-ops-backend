require('dotenv').config();
const mongoose = require('mongoose');
const app = require('./app');
const { initCronJobs } = require('./modules/notification/cron');
const connectDB = require('./config/db');

connectDB();

const express = require('express');
const app = express();
const port = 3000;

app.get('/', (req, res) => {
  res.send('Hello, World!');
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});