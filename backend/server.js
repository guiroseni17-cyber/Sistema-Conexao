const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const path = require('path');
require('dotenv').config();

const db = require('./config/db');
const { migrar } = require('./config/migrate');
const { autenticar } = require('./middleware/auth');
const { auditoria, auditoriaLogin } = require('./middleware/auditoria');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const productRoutes = require('./routes/products');
const modelRoutes = require('./routes/models');
const paiRoutes = require('./routes/pais');
const clientRoutes = require('./routes/clients');
const orderRoutes = require('./routes/orders');
const supplierRoutes = require('./routes/suppliers');
const purchaseRoutes = require('./routes/purchases');
const reportRoutes = require('./routes/reports');
const metaRoutes = require('./routes/metas');
const financeRoutes = require('./routes/finance');
const logRoutes = require('./routes/logs');
const catalogoRoutes = require('./routes/catalogo');
const catalogoAdminRoutes = require('./routes/catalogo-admin');
const catalogoAtacadoRoutes = require('./routes/catalogo-atacado');

const app = express();

app.use(cors());
app.use(express.json({ limit: '5mb' })); // 5mb: importação de planilha manda várias linhas de uma vez

// Serve o frontend (HTML/CSS/JS) diretamente pelo mesmo servidor
app.use(express.static(path.join(__dirname, 'frontend')));

// Login não exige token (é ele quem gera o token)
app.use('/api/auth', auditoriaLogin, authRoutes);

// Catálogo PÚBLICO: o cliente abre o link, vê os aparelhos e reserva, sem login.
// (Só devolve itens marcados para o catálogo e nunca mostra custo, IMEI ou observações internas.)
app.use('/api/catalogo', catalogoRoutes);

// Catálogo de ATACADO (lojista): protegido por senha. Link: seusite.com/atacado
app.use('/api/catalogo-atacado', catalogoAtacadoRoutes);
app.get('/atacado', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'atacado.html')));

// Link curto para mandar ao cliente: seusite.com/catalogo
app.get('/catalogo', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'catalogo.html')));

// A partir daqui, toda rota de API exige login
app.use('/api', autenticar);

// Registra tudo o que cada pessoa faz (tela Administração > Logs)
app.use('/api', auditoria);

app.use('/api/usuarios', userRoutes);
app.use('/api/produtos', productRoutes);
app.use('/api/modelos', modelRoutes);
app.use('/api/pais', paiRoutes);
app.use('/api/clientes', clientRoutes);
app.use('/api/pedidos', orderRoutes);
app.use('/api/fornecedores', supplierRoutes);
app.use('/api/compras', purchaseRoutes);
app.use('/api/relatorios', reportRoutes);
app.use('/api/metas', metaRoutes);
app.use('/api/financeiro', financeRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/catalogo-admin', catalogoAdminRoutes);

app.get('/api', (req, res) => {
    res.json({ sistema: 'Strock Phone API', status: 'online' });
});

// Se ainda não existe nenhum usuário cadastrado, cria um admin padrão
// para você conseguir entrar pela primeira vez.
async function garantirUsuarioAdmin() {
    try {
        const [rows] = await db.query('SELECT COUNT(*) AS total FROM usuarios');
        if (rows[0].total === 0) {
            const senhaHash = await bcrypt.hash('admin123', 10);
            await db.query(
                'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)',
                ['Administrador', 'admin@foneninja.com', senhaHash, 'admin']
            );
            console.log('====================================================');
            console.log('Usuário admin criado automaticamente:');
            console.log('  E-mail: admin@foneninja.com');
            console.log('  Senha:  admin123');
            console.log('IMPORTANTE: troque essa senha assim que entrar!');
            console.log('====================================================');
        }
    } catch (err) {
        console.error('Aviso: não foi possível checar/criar o usuário admin automaticamente:', err.code || err.message || err);
    }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
    console.log(`Strock Phone rodando em http://localhost:${PORT}`);     
    console.log('Banco de dados:', process.env.DB_HOST ? `${process.env.DB_HOST}:${process.env.DB_PORT}` : 'DB_HOST NÃO DEFINIDO (usando localhost)');
    try {
        await migrar();
    } catch (err) {
        console.error('ERRO na migração do banco (o upgrade com IMEI 2/serial/bateria depende dela):', err.message);
    }
    await garantirUsuarioAdmin();
});
