const express = require('express');
const router = express.Router();
const controller = require('../controllers/catalogoController');

// Rotas PÚBLICAS (o cliente abre pelo link, sem login)
router.get('/', controller.listarPublico);
router.get('/midia/:id', controller.midia);
router.get('/:id', controller.detalhePublico);
router.post('/:id/reservar', controller.reservar);

module.exports = router;
