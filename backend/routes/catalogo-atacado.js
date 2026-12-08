const express = require('express');
const router = express.Router();
const controller = require('../controllers/catalogoController');

// Catálogo de ATACADO: público só até a tela de senha. A lista exige o token gerado em /entrar.
router.post('/entrar', controller.entrarAtacado);
router.get('/', controller.autenticarAtacado, controller.listarAtacado);

module.exports = router;
