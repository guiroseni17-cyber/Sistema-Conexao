const express = require('express');
const router = express.Router();
const { apenasAdmin } = require('../middleware/auth');
const controller = require('../controllers/catalogoController');

// Rotas da EQUIPE (exigem login; ver server.js)
router.get('/produtos', controller.listarAdmin);
router.put('/produtos/:id', controller.editarProduto);
router.get('/produtos/:id/midias', controller.listarMidias);
// O corpo é o próprio arquivo (foto/vídeo), por isso o express.raw
router.post('/produtos/:id/midias',
    express.raw({ type: ['image/*', 'video/*'], limit: '32mb' }),
    controller.enviarMidia);
router.delete('/midias/:id', controller.removerMidia);
router.put('/midias/:id/capa', controller.definirCapa);

router.get('/reservas', controller.listarReservas);
router.put('/reservas/:id/status', controller.mudarStatusReserva);

router.get('/config', controller.lerConfigAdmin);
router.put('/config', apenasAdmin, controller.salvarConfig);

module.exports = router;
