const db = require('../config/db');

// ============================================================
// Catálogo online
// - Parte PÚBLICA (cliente, sem login): lista, detalhe, fotos/vídeos e reserva.
// - Parte ADMIN (equipe, com login): publicar, enviar fotos/vídeos, ver reservas, configurar.
// Nada de preço de custo, IMEI, serial ou observações internas sai pela parte pública.
// ============================================================

// Reserva que ainda "segura" o aparelho: confirmada, ou pendente que ainda não venceu
const RESERVA_ATIVA = `(r.status = 'confirmada' OR (r.status = 'pendente' AND r.expira_em > NOW()))`;

const LIMITES = {
    fotoBytes: 8 * 1024 * 1024,
    videoBytes: 30 * 1024 * 1024,
    maxFotos: 12,
    maxVideos: 3
};
const TIPOS_ACEITOS = {
    'image/jpeg': 'foto', 'image/png': 'foto', 'image/webp': 'foto',
    'video/mp4': 'video', 'video/quicktime': 'video', 'video/webm': 'video'
};

const CONFIG_PADRAO = {
    nome_loja: 'Strock Phone',
    whatsapp: '',
    endereco: '',
    horas_reserva: '24',
    mensagem_topo: 'Aparelhos disponíveis em loja. Reserve o seu!',
    // Catálogo de ATACADO (só lojista): senha de acesso e frase do topo
    senha_atacado: '',
    mensagem_atacado: 'Tabela de preços para lojistas. Monte o pedido e envie pelo WhatsApp.'
};

async function lerConfig() {
    const cfg = { ...CONFIG_PADRAO };
    try {
        const [rows] = await db.query('SELECT chave, valor FROM catalogo_config');
        rows.forEach(r => { if (r.valor !== null && r.valor !== '') cfg[r.chave] = r.valor; });
    } catch (e) { /* usa o padrão */ }
    return cfg;
}

const soDigitos = v => String(v || '').replace(/\D/g, '');

// Número para o link do WhatsApp (acrescenta o 55 do Brasil quando faltar)
function numeroWhatsapp(v) {
    const d = soDigitos(v);
    if (!d) return '';
    return (d.length === 10 || d.length === 11) ? '55' + d : d;
}

// ---------- limite simples contra spam de reservas (por IP) ----------
const tentativas = new Map();
function passouDoLimite(ip) {
    const agora = Date.now();
    const janela = 60 * 60 * 1000;
    const lista = (tentativas.get(ip) || []).filter(t => agora - t < janela);
    if (lista.length >= 10) { tentativas.set(ip, lista); return true; }
    lista.push(agora);
    tentativas.set(ip, lista);
    return false;
}
setInterval(() => {
    const agora = Date.now();
    for (const [ip, lista] of tentativas) {
        const viva = lista.filter(t => agora - t < 3600000);
        if (viva.length) tentativas.set(ip, viva); else tentativas.delete(ip);
    }
}, 30 * 60 * 1000).unref();

function ipDe(req) {
    const xff = req.headers['x-forwarded-for'];
    return String(xff ? xff.split(',')[0] : (req.socket?.remoteAddress || '')).trim().slice(0, 60);
}

// ============================================================
// PÚBLICO
// ============================================================

const SELECT_PUBLICO = `
    SELECT p.id, p.nome, p.modelo, p.categoria, p.condicao, p.bateria, p.garantia,
           p.preco_venda, p.descricao_catalogo, p.quantidade,
           (SELECT m.id FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'foto' ORDER BY m.ordem, m.id LIMIT 1) AS capa_id,
           (SELECT COUNT(*) FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'foto') AS fotos,
           (SELECT COUNT(*) FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'video') AS videos,
           (SELECT COUNT(*) FROM reservas r WHERE r.produto_id = p.id AND ${RESERVA_ATIVA}) AS reservadas
    FROM produtos p
    WHERE p.ativo = TRUE AND p.no_catalogo = TRUE AND p.quantidade > 0
`;

function formatarPublico(p) {
    const disponiveis = Math.max(Number(p.quantidade) - Number(p.reservadas), 0);
    return {
        id: p.id,
        nome: p.nome,
        modelo: p.modelo,
        categoria: p.categoria,
        condicao: p.condicao,
        bateria: p.bateria,
        garantia: p.garantia,
        preco: Number(p.preco_venda),
        descricao: p.descricao_catalogo,
        capa_id: p.capa_id,
        fotos: Number(p.fotos),
        videos: Number(p.videos),
        disponiveis,
        reservado: disponiveis === 0
    };
}

exports.listarPublico = async (req, res) => {
    try {
        const [rows] = await db.query(SELECT_PUBLICO + ` ORDER BY (p.categoria = 'iphone') DESC, p.criado_em DESC`);
        const cfg = await lerConfig();
        res.set('Cache-Control', 'no-store');
        res.json({
            loja: {
                nome: cfg.nome_loja,
                whatsapp: numeroWhatsapp(cfg.whatsapp),
                endereco: cfg.endereco,
                mensagem_topo: cfg.mensagem_topo,
                horas_reserva: Number(cfg.horas_reserva) || 24
            },
            produtos: rows.map(formatarPublico)
        });
    } catch (err) {
        res.status(500).json({ erro: 'Não foi possível carregar o catálogo agora.' });
    }
};

exports.detalhePublico = async (req, res) => {
    try {
        const [rows] = await db.query(SELECT_PUBLICO + ' AND p.id = ?', [req.params.id]);
        if (!rows.length) return res.status(404).json({ erro: 'Esse aparelho não está mais disponível.' });
        const [midias] = await db.query(
            'SELECT id, tipo FROM produto_midias WHERE produto_id = ? ORDER BY (tipo = \'video\'), ordem, id', [req.params.id]
        );
        res.set('Cache-Control', 'no-store');
        res.json({ ...formatarPublico(rows[0]), midias });
    } catch (err) {
        res.status(500).json({ erro: 'Não foi possível carregar o aparelho.' });
    }
};

// Entrega a foto/vídeo. Vídeo precisa aceitar "Range" (pedaços) para tocar no iPhone.
exports.midia = async (req, res) => {
    try {
        const [meta] = await db.query('SELECT id, mime, tamanho FROM produto_midias WHERE id = ?', [req.params.id]);
        if (!meta.length) return res.status(404).end();
        const { mime, tamanho } = meta[0];
        res.set({
            'Content-Type': mime,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=604800, immutable'
        });

        const faixa = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (faixa && (faixa[1] || faixa[2])) {
            let inicio = faixa[1] ? parseInt(faixa[1], 10) : Math.max(tamanho - parseInt(faixa[2], 10), 0);
            let fim = faixa[1] && faixa[2] ? parseInt(faixa[2], 10) : tamanho - 1;
            fim = Math.min(fim, tamanho - 1);
            if (inicio > fim || inicio >= tamanho) {
                res.set('Content-Range', `bytes */${tamanho}`);
                return res.status(416).end();
            }
            const [[parte]] = await db.query(
                'SELECT SUBSTRING(dados, ?, ?) AS parte FROM produto_midias WHERE id = ?',
                [inicio + 1, fim - inicio + 1, req.params.id]
            );
            res.status(206).set({
                'Content-Range': `bytes ${inicio}-${fim}/${tamanho}`,
                'Content-Length': parte.parte.length
            });
            return res.end(parte.parte);
        }

        const [[arq]] = await db.query('SELECT dados FROM produto_midias WHERE id = ?', [req.params.id]);
        res.set('Content-Length', arq.dados.length);
        res.end(arq.dados);
    } catch (err) {
        res.status(500).end();
    }
};

// Cliente reserva um aparelho
exports.reservar = async (req, res) => {
    const ip = ipDe(req);
    const { nome, telefone, observacao, site } = req.body || {};
    // Campo "site" é uma armadilha para robôs: pessoa de verdade nunca preenche
    if (site) return res.json({ ok: true });

    const nomeLimpo = String(nome || '').trim().replace(/\s+/g, ' ');
    const fone = soDigitos(telefone);
    if (nomeLimpo.length < 2 || nomeLimpo.length > 100) return res.status(400).json({ erro: 'Informe seu nome.' });
    if (fone.length < 10 || fone.length > 13) return res.status(400).json({ erro: 'Informe seu WhatsApp com DDD. Ex.: (11) 99999-9999' });
    const obs = String(observacao || '').trim().slice(0, 300) || null;

    if (passouDoLimite(ip)) {
        return res.status(429).json({ erro: 'Muitas tentativas seguidas. Chame a loja pelo WhatsApp para reservar.' });
    }

    const cfg = await lerConfig();
    const horas = Math.min(Math.max(Number(cfg.horas_reserva) || 24, 1), 168);

    let conn;
    try {
        conn = await db.getConnection();
        await conn.beginTransaction();

        // Trava a linha do produto: dois clientes reservando ao mesmo tempo não passam os dois
        const [prod] = await conn.query(
            'SELECT id, nome, quantidade FROM produtos WHERE id = ? AND ativo = TRUE AND no_catalogo = TRUE FOR UPDATE',
            [req.params.id]
        );
        if (!prod.length || prod[0].quantidade <= 0) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Esse aparelho não está mais disponível.' });
        }

        // Mesma pessoa pedindo de novo: não duplica
        const [repetida] = await conn.query(
            `SELECT r.id, r.expira_em FROM reservas r
             WHERE r.produto_id = ? AND r.telefone = ? AND ${RESERVA_ATIVA} LIMIT 1`,
            [prod[0].id, fone]
        );
        let reservaId;
        if (repetida.length) {
            reservaId = repetida[0].id;
        } else {
            const [[cont]] = await conn.query(
                `SELECT COUNT(*) AS total FROM reservas r WHERE r.produto_id = ? AND ${RESERVA_ATIVA}`, [prod[0].id]
            );
            if (prod[0].quantidade - cont.total <= 0) {
                await conn.rollback();
                return res.status(409).json({ erro: 'Esse aparelho acabou de ser reservado por outro cliente.' });
            }
            const [ins] = await conn.query(
                `INSERT INTO reservas (produto_id, nome_cliente, telefone, observacao, expira_em, ip)
                 VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR), ?)`,
                [prod[0].id, nomeLimpo, fone, obs, horas, ip]
            );
            reservaId = ins.insertId;
        }
        await conn.commit();

        const wa = numeroWhatsapp(cfg.whatsapp);
        const texto = `Olá! Acabei de reservar o ${prod[0].nome} no catálogo (reserva #${reservaId}). Meu nome é ${nomeLimpo}.`;
        res.status(201).json({
            ok: true,
            id: reservaId,
            horas,
            produto: prod[0].nome,
            whatsapp_url: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(texto)}` : null
        });
    } catch (err) {
        if (conn) { try { await conn.rollback(); } catch (e) { /* ignora */ } }
        res.status(500).json({ erro: 'Não foi possível reservar agora. Tente de novo ou chame a loja.' });
    } finally {
        if (conn) conn.release();
    }
};

// ============================================================
// ADMIN (equipe logada)
// ============================================================

exports.listarAdmin = async (req, res) => {
    try {
        const { busca } = req.query;
        let sql = `
            SELECT p.id, p.nome, p.modelo, p.categoria, p.condicao, p.quantidade, p.preco_venda,
                   p.no_catalogo, p.descricao_catalogo,
                   (SELECT m.id FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'foto' ORDER BY m.ordem, m.id LIMIT 1) AS capa_id,
                   (SELECT COUNT(*) FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'foto') AS fotos,
                   (SELECT COUNT(*) FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'video') AS videos,
                   (SELECT COUNT(*) FROM reservas r WHERE r.produto_id = p.id AND ${RESERVA_ATIVA}) AS reservadas
            FROM produtos p
            WHERE p.ativo = TRUE
        `;
        const params = [];
        if (busca) {
            sql += ' AND (p.nome LIKE ? OR p.modelo LIKE ?)';
            params.push(`%${busca}%`, `%${busca}%`);
        }
        sql += ' ORDER BY p.no_catalogo DESC, (p.quantidade > 0) DESC, p.criado_em DESC';
        const [rows] = await db.query(sql, params);
        res.json(rows.map(r => ({ ...r, no_catalogo: !!r.no_catalogo })));
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar o catálogo', detalhe: err.message });
    }
};

exports.editarProduto = async (req, res) => {
    try {
        const campos = [];
        const params = [];
        if (req.body.no_catalogo !== undefined) {
            campos.push('no_catalogo = ?');
            params.push(req.body.no_catalogo ? 1 : 0);
        }
        if (req.body.descricao_catalogo !== undefined) {
            campos.push('descricao_catalogo = ?');
            params.push(String(req.body.descricao_catalogo || '').trim().slice(0, 1000) || null);
        }
        if (!campos.length) return res.status(400).json({ erro: 'Nada para alterar' });
        params.push(req.params.id);
        const [r] = await db.query(`UPDATE produtos SET ${campos.join(', ')} WHERE id = ? AND ativo = TRUE`, params);
        if (!r.affectedRows) return res.status(404).json({ erro: 'Produto não encontrado' });
        res.json({ mensagem: 'Catálogo atualizado' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao atualizar', detalhe: err.message });
    }
};

exports.listarMidias = async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT id, tipo, mime, tamanho, ordem FROM produto_midias WHERE produto_id = ? ORDER BY (tipo = \'video\'), ordem, id',
            [req.params.id]
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar fotos e vídeos', detalhe: err.message });
    }
};

// O corpo da requisição é o próprio arquivo (express.raw na rota)
exports.enviarMidia = async (req, res) => {
    try {
        const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const tipo = TIPOS_ACEITOS[mime];
        if (!tipo) return res.status(400).json({ erro: 'Formato não aceito. Use JPG, PNG, WEBP (foto) ou MP4/MOV (vídeo).' });
        const arquivo = req.body;
        if (!Buffer.isBuffer(arquivo) || !arquivo.length) return res.status(400).json({ erro: 'Arquivo vazio' });
        const maximo = tipo === 'foto' ? LIMITES.fotoBytes : LIMITES.videoBytes;
        if (arquivo.length > maximo) {
            return res.status(413).json({ erro: `Arquivo grande demais (máximo ${Math.round(maximo / 1048576)} MB para ${tipo === 'foto' ? 'foto' : 'vídeo'}).` });
        }

        const [prod] = await db.query('SELECT id, no_catalogo FROM produtos WHERE id = ? AND ativo = TRUE', [req.params.id]);
        if (!prod.length) return res.status(404).json({ erro: 'Produto não encontrado' });

        const [[cont]] = await db.query(
            `SELECT SUM(tipo = 'foto') AS fotos, SUM(tipo = 'video') AS videos, COUNT(*) AS total, COALESCE(MAX(ordem), 0) AS ordem
             FROM produto_midias WHERE produto_id = ?`, [req.params.id]
        );
        if (tipo === 'foto' && Number(cont.fotos) >= LIMITES.maxFotos) return res.status(400).json({ erro: `Máximo de ${LIMITES.maxFotos} fotos por aparelho.` });
        if (tipo === 'video' && Number(cont.videos) >= LIMITES.maxVideos) return res.status(400).json({ erro: `Máximo de ${LIMITES.maxVideos} vídeos por aparelho.` });

        const nomeArq = decodeURIComponent(String(req.headers['x-nome-arquivo'] || '')).slice(0, 150) || null;
        const [ins] = await db.query(
            'INSERT INTO produto_midias (produto_id, tipo, mime, nome_arquivo, tamanho, ordem, dados) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [req.params.id, tipo, mime, nomeArq, arquivo.length, Number(cont.ordem) + 1, arquivo]
        );

        // Primeira foto de um aparelho ainda fora do catálogo: já publica
        let publicado = !!prod[0].no_catalogo;
        if (tipo === 'foto' && !publicado && Number(cont.fotos) === 0) {
            await db.query('UPDATE produtos SET no_catalogo = TRUE WHERE id = ?', [req.params.id]);
            publicado = true;
        }
        res.status(201).json({ id: ins.insertId, tipo, publicado });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao salvar o arquivo', detalhe: err.message });
    }
};

exports.removerMidia = async (req, res) => {
    try {
        const [r] = await db.query('DELETE FROM produto_midias WHERE id = ?', [req.params.id]);
        if (!r.affectedRows) return res.status(404).json({ erro: 'Arquivo não encontrado' });
        res.json({ mensagem: 'Arquivo removido' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao remover', detalhe: err.message });
    }
};

// Define a foto como capa (primeira da lista)
exports.definirCapa = async (req, res) => {
    try {
        const [m] = await db.query('SELECT produto_id FROM produto_midias WHERE id = ?', [req.params.id]);
        if (!m.length) return res.status(404).json({ erro: 'Arquivo não encontrado' });
        const [[menor]] = await db.query('SELECT COALESCE(MIN(ordem), 0) AS menor FROM produto_midias WHERE produto_id = ?', [m[0].produto_id]);
        await db.query('UPDATE produto_midias SET ordem = ? WHERE id = ?', [Number(menor.menor) - 1, req.params.id]);
        res.json({ mensagem: 'Capa atualizada' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao definir a capa', detalhe: err.message });
    }
};

exports.listarReservas = async (req, res) => {
    try {
        const { status } = req.query;
        let sql = `
            SELECT r.id, r.produto_id, r.nome_cliente, r.telefone, r.observacao, r.status, r.criado_em, r.expira_em,
                   (r.status = 'pendente' AND r.expira_em <= NOW()) AS vencida,
                   p.nome AS produto_nome, p.preco_venda, p.quantidade AS estoque
            FROM reservas r
            LEFT JOIN produtos p ON p.id = r.produto_id
        `;
        const params = [];
        if (status === 'abertas') {
            sql += ` WHERE r.status IN ('pendente', 'confirmada')`;
        } else if (status) {
            sql += ' WHERE r.status = ?';
            params.push(status);
        }
        sql += ' ORDER BY r.criado_em DESC LIMIT 300';
        const [rows] = await db.query(sql, params);
        res.json(rows.map(r => ({ ...r, vencida: !!r.vencida })));
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar reservas', detalhe: err.message });
    }
};

exports.mudarStatusReserva = async (req, res) => {
    try {
        const { status } = req.body;
        if (!['pendente', 'confirmada', 'cancelada', 'concluida'].includes(status)) {
            return res.status(400).json({ erro: 'Status inválido' });
        }
        // Reativar/confirmar renova o prazo (pendente volta a contar as horas configuradas)
        const cfg = await lerConfig();
        const horas = Math.min(Math.max(Number(cfg.horas_reserva) || 24, 1), 168);
        const [r] = await db.query(
            `UPDATE reservas SET status = ?, expira_em = IF(? = 'pendente', DATE_ADD(NOW(), INTERVAL ? HOUR), expira_em) WHERE id = ?`,
            [status, status, horas, req.params.id]
        );
        if (!r.affectedRows) return res.status(404).json({ erro: 'Reserva não encontrada' });
        res.json({ mensagem: 'Reserva atualizada' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao atualizar a reserva', detalhe: err.message });
    }
};

exports.lerConfigAdmin = async (req, res) => {
    const cfg = await lerConfig();
    // A senha do atacado só aparece para administrador
    if (req.user?.papel !== 'admin') delete cfg.senha_atacado;
    res.json(cfg);
};

exports.salvarConfig = async (req, res) => {
    try {
        for (const chave of Object.keys(CONFIG_PADRAO)) {
            if (req.body[chave] === undefined) continue;
            let valor = String(req.body[chave] ?? '').trim().slice(0, 300);
            if (chave === 'whatsapp') valor = soDigitos(valor);
            if (chave === 'senha_atacado') valor = valor.slice(0, 60);
            if (chave === 'horas_reserva') valor = String(Math.min(Math.max(parseInt(valor, 10) || 24, 1), 168));
            await db.query(
                'INSERT INTO catalogo_config (chave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)',
                [chave, valor]
            );
        }
        res.json({ mensagem: 'Configurações salvas' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao salvar', detalhe: err.message });
    }
};


// ============================================================
// CATÁLOGO DE ATACADO (só lojista, com senha)
// - Preço = preco_venda_atacado (nunca o de varejo).
// - Mostra todo item ativo, em estoque, que tenha preço de atacado preenchido.
// - Sem senha cadastrada nas configurações, o catálogo fica desligado.
// ============================================================
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const tentativasAtacado = new Map();
function limiteLoginAtacado(ip) {
    const agora = Date.now();
    const lista = (tentativasAtacado.get(ip) || []).filter(t => agora - t < 15 * 60 * 1000);
    if (lista.length >= 8) { tentativasAtacado.set(ip, lista); return true; }
    lista.push(agora);
    tentativasAtacado.set(ip, lista);
    return false;
}

function senhasIguais(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

exports.entrarAtacado = async (req, res) => {
    try {
        const cfg = await lerConfig();
        if (!cfg.senha_atacado) {
            return res.status(503).json({ erro: 'O catálogo de atacado ainda não foi ativado pela loja.' });
        }
        if (limiteLoginAtacado(ipDe(req))) {
            return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo em alguns minutos.' });
        }
        if (!senhasIguais(req.body?.senha || '', cfg.senha_atacado)) {
            return res.status(401).json({ erro: 'Senha incorreta.' });
        }
        // O token guarda um "carimbo" da senha: trocar a senha derruba os acessos antigos
        const carimbo = crypto.createHash('sha256').update(cfg.senha_atacado).digest('hex').slice(0, 12);
        const token = jwt.sign({ atacado: true, c: carimbo }, process.env.JWT_SECRET, { expiresIn: '12h' });
        res.json({ token });
    } catch (err) {
        res.status(500).json({ erro: 'Não foi possível entrar agora.' });
    }
};

exports.autenticarAtacado = async (req, res, next) => {
    try {
        const cab = req.headers.authorization || '';
        if (!cab.startsWith('Bearer ')) return res.status(401).json({ erro: 'Acesso restrito.' });
        const dados = jwt.verify(cab.split(' ')[1], process.env.JWT_SECRET);
        const cfg = await lerConfig();
        const carimbo = cfg.senha_atacado
            ? crypto.createHash('sha256').update(cfg.senha_atacado).digest('hex').slice(0, 12) : null;
        if (!dados.atacado || !carimbo || dados.c !== carimbo) {
            return res.status(401).json({ erro: 'Acesso expirado. Entre de novo.' });
        }
        next();
    } catch (err) {
        res.status(401).json({ erro: 'Acesso expirado. Entre de novo.' });
    }
};

exports.listarAtacado = async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT p.id, p.nome, p.modelo, p.categoria, p.condicao, p.bateria, p.garantia,
                   p.preco_venda_atacado, p.descricao_catalogo, p.quantidade,
                   (SELECT m.id FROM produto_midias m WHERE m.produto_id = p.id AND m.tipo = 'foto' ORDER BY m.ordem, m.id LIMIT 1) AS capa_id
            FROM produtos p
            WHERE p.ativo = TRUE AND p.quantidade > 0 AND p.preco_venda_atacado > 0
            ORDER BY (p.categoria = 'iphone') DESC, p.nome ASC
        `);
        const cfg = await lerConfig();
        res.set('Cache-Control', 'no-store');
        res.json({
            loja: {
                nome: cfg.nome_loja,
                whatsapp: numeroWhatsapp(cfg.whatsapp),
                mensagem_topo: cfg.mensagem_atacado
            },
            produtos: rows.map(p => ({
                id: p.id,
                nome: p.nome,
                modelo: p.modelo,
                categoria: p.categoria,
                condicao: p.condicao,
                bateria: p.bateria,
                garantia: p.garantia,
                preco: Number(p.preco_venda_atacado),
                descricao: p.descricao_catalogo,
                capa_id: p.capa_id,
                disponiveis: Number(p.quantidade)
            }))
        });
    } catch (err) {
        res.status(500).json({ erro: 'Não foi possível carregar o catálogo agora.' });
    }
};
