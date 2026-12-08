const db = require('../config/db');
const { normalizarCategoria, usaEstoqueMinimo } = require('../utils/categorias');

// Listar todos os produtos (com filtro opcional por busca/categoria)
exports.listar = async (req, res) => {
    try {
        const { busca, categoria } = req.query;
        let sql = `
            SELECT p.*, f.nome AS fornecedor_nome, pt.pedido_id AS troca_pedido_id, c.nome AS troca_cliente_nome
            FROM produtos p
            LEFT JOIN fornecedores f ON f.id = p.fornecedor_id
            LEFT JOIN pedido_trocas pt ON pt.produto_id = p.id
            LEFT JOIN pedidos ped ON ped.id = pt.pedido_id
            LEFT JOIN clientes c ON c.id = ped.cliente_id
            WHERE p.ativo = TRUE
        `;
        const params = [];

        if (busca) {
            sql += ' AND (p.nome LIKE ? OR p.modelo LIKE ? OR p.imei LIKE ? OR p.imei2 LIKE ? OR p.numero_serie LIKE ? OR f.nome LIKE ?)';
            params.push(`%${busca}%`, `%${busca}%`, `%${busca}%`, `%${busca}%`, `%${busca}%`, `%${busca}%`);
        }
        if (categoria) {
            sql += ' AND p.categoria = ?';
            params.push(categoria);
        }
        sql += ' ORDER BY (p.quantidade > 0) DESC, p.criado_em DESC';

        const [rows] = await db.query(sql, params);
        // Preço de custo e fornecedor são informação só do administrador
        if (req.user?.papel !== 'admin') rows.forEach(r => { delete r.preco_custo; delete r.fornecedor_id; delete r.fornecedor_nome; });
        res.json(rows);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar produtos', detalhe: err.message });
    }
};

// Buscar um produto por id
exports.buscarPorId = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM produtos WHERE id = ?', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ erro: 'Produto não encontrado' });
        if (req.user?.papel !== 'admin') { delete rows[0].preco_custo; delete rows[0].fornecedor_id; }
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao buscar produto', detalhe: err.message });
    }
};

// Lê e valida os campos de um aparelho/produto (mesmos campos do formulário de upgrade):
// preço de compra, desconto, garantia, bateria, IMEI 1/2, serial e preço de venda varejo/atacado.
// O custo no estoque = preço de compra − desconto.
function lerCamposDoProduto(b) {
    const vazio = v => v === undefined || v === null || String(v).trim() === '';
    const texto = v => (vazio(v) ? null : String(v).trim());

    let custo = vazio(b.preco_custo) ? 0 : Number(b.preco_custo);
    if (!vazio(b.preco_compra)) {
        const compra = Number(b.preco_compra);
        const desconto = Number(b.desconto) || 0;
        if (isNaN(compra) || compra < 0) return { erro: 'Preço de compra inválido' };
        if (desconto < 0 || desconto > compra) return { erro: 'O desconto não pode ser maior que o preço de compra' };
        custo = compra - desconto;
    }

    let bateria = null;
    if (!vazio(b.bateria)) {
        bateria = Number(b.bateria);
        if (isNaN(bateria) || bateria < 0 || bateria > 100) return { erro: 'A bateria deve ser um valor entre 0 e 100%' };
    }

    const imei = texto(b.imei);
    const imei2 = texto(b.imei2);
    if (imei && imei2 && imei === imei2) return { erro: 'IMEI 1 e IMEI 2 não podem ser iguais' };

    return {
        custo, bateria, imei, imei2,
        numero_serie: texto(b.numero_serie),
        garantia: texto(b.garantia),
        fornecedor_id: vazio(b.fornecedor_id) ? null : Number(b.fornecedor_id),
        atacado: vazio(b.preco_venda_atacado) ? null : Number(b.preco_venda_atacado)
    };
}

// Algum dos IMEIs já está em outro produto ativo?
async function imeiJaCadastrado(imei, imei2, ignorarId) {
    const imeis = [imei, imei2].filter(Boolean);
    if (!imeis.length) return false;
    let sql = 'SELECT id FROM produtos WHERE ativo = TRUE AND (imei IN (?) OR imei2 IN (?))';
    const params = [imeis, imeis];
    if (ignorarId) { sql += ' AND id != ?'; params.push(ignorarId); }
    const [dup] = await db.query(sql, params);
    return dup.length > 0;
}

// Criar produto manualmente (entrada manual, não troca).
// Pode partir de uma variação de PRODUTO PAI (modelo_base_id): os dados vêm do catálogo
// e, se já existir no estoque um item dessa variação sem IMEI, a quantidade é somada nele.
exports.criar = async (req, res) => {
    try {
        let {
            nome, categoria, marca, modelo, condicao,
            quantidade, estoque_minimo, preco_venda, observacoes, modelo_base_id
        } = req.body;

        let base = null;
        if (modelo_base_id) {
            const [bases] = await db.query(
                'SELECT * FROM modelos_base WHERE id = ? AND ativo = TRUE', [modelo_base_id]
            );
            if (bases.length === 0) {
                return res.status(400).json({ erro: 'A variação do produto pai escolhida não existe mais no catálogo' });
            }
            base = bases[0];
            nome = nome || base.nome;
            categoria = categoria || base.categoria;
            marca = marca ?? base.marca;
            modelo = modelo || base.modelo;
            condicao = condicao || base.condicao;
            if (preco_venda === undefined || preco_venda === null || preco_venda === '') preco_venda = base.preco_venda;
        }
        if (preco_venda === undefined || preco_venda === null || preco_venda === '') preco_venda = 0;

        if (!nome) {
            return res.status(400).json({ erro: 'O nome do produto é obrigatório' });
        }

        const c = lerCamposDoProduto(req.body);
        if (c.erro) return res.status(400).json({ erro: c.erro });

        // Todo iPhone precisa de pelo menos o IMEI 1 para entrar no estoque
        if (normalizarCategoria(categoria) === 'iphone' && !c.imei) {
            return res.status(400).json({ erro: 'Todo iPhone precisa ter pelo menos o IMEI 1 para entrar no estoque.' });
        }

        if (await imeiJaCadastrado(c.imei, c.imei2, null)) {
            return res.status(400).json({ erro: 'Já existe um produto ativo cadastrado com esse IMEI' });
        }

        const qtd = Number(quantidade) || 0;
        const referencia = base ? `Entrada manual (produto pai: ${modelo || base.nome})` : 'Cadastro manual do produto';

        // Variação sem IMEI/serial que já está no estoque: repõe em vez de duplicar o item
        if (base && !c.imei && !c.imei2 && !c.numero_serie) {
            const [existente] = await db.query(
                'SELECT id FROM produtos WHERE modelo_base_id = ? AND ativo = TRUE AND imei IS NULL ORDER BY id LIMIT 1',
                [base.id]
            );
            if (existente.length > 0) {
                const produtoId = existente[0].id;
                await db.query(
                    'UPDATE produtos SET quantidade = quantidade + ?, preco_custo = IF(? > 0, ?, preco_custo), fornecedor_id = COALESCE(?, fornecedor_id) WHERE id = ?',
                    [qtd, c.custo, c.custo, c.fornecedor_id, produtoId]
                );
                if (qtd > 0) {
                    await db.query(
                        `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                         VALUES (?, 'ajuste_manual', ?, ?, ?)`,
                        [produtoId, qtd, referencia, req.user?.id || null]
                    );
                }
                return res.status(200).json({
                    id: produtoId,
                    somado: true,
                    mensagem: `Esta variação já estava no estoque: ${qtd} unidade(s) somada(s) ao item existente.`
                });
            }
        }

        const categoriaFinal = normalizarCategoria(categoria);
        // Estoque mínimo só existe para acessório e blindagem
        const minimo = usaEstoqueMinimo(categoriaFinal) ? (estoque_minimo ?? 2) : 0;

        const [result] = await db.query(
            `INSERT INTO produtos
                (nome, categoria, marca, modelo, imei, imei2, numero_serie, bateria, garantia, condicao,
                 quantidade, estoque_minimo, preco_custo, preco_venda, preco_venda_atacado, origem, observacoes, modelo_base_id, fornecedor_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?, ?)`,
            [nome, categoriaFinal, marca || null, modelo || null, c.imei, c.imei2, c.numero_serie, c.bateria, c.garantia,
             condicao || 'novo', qtd, minimo, c.custo, preco_venda, c.atacado, observacoes || null, base ? base.id : null, c.fornecedor_id]
        );

        if (qtd > 0) {
            await db.query(
                `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                 VALUES (?, 'ajuste_manual', ?, ?, ?)`,
                [result.insertId, qtd, referencia, req.user?.id || null]
            );
        }

        res.status(201).json({ id: result.insertId, mensagem: 'Produto cadastrado com sucesso' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao cadastrar produto', detalhe: err.message });
    }
};

// ---------------------------------------------------------------------------
// Importação em lote (planilha): várias entradas de aparelhos de uma vez.
// A tela lê o Excel/CSV e manda as linhas; aqui cada linha é validada (produto pai, IMEI,
// fornecedor...) e só as válidas entram no estoque. Com simular=true nada é gravado: devolve
// só o resultado de cada linha, para a pessoa conferir antes de confirmar.
// ---------------------------------------------------------------------------
const LIMITE_LINHAS_IMPORTACAO = 500;

// minúsculas, sem acento e sem pontuação: "Seminovo - Bom" -> "seminovo bom"
const normTexto = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Aceita 1234.5, "1234,5" e "R$ 1.234,50"
function lerNumero(v) {
    if (v === undefined || v === null || String(v).trim() === '') return null;
    if (typeof v === 'number') return isNaN(v) ? NaN : v;
    let t = String(v).replace(/R\$/gi, '').replace(/\s/g, '').replace('%', '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return isNaN(n) ? NaN : n;
}

const CONDICOES_IMPORTACAO = {
    'novo': 'novo', 'lacrado': 'novo',
    'seminovo': 'seminovo_bom', 'seminovo bom': 'seminovo_bom',
    'seminovo excelente': 'seminovo_excelente', 'seminovo regular': 'seminovo_regular'
};

async function validarLinhasImportacao(linhas) {
    const [bases] = await db.query(
        `SELECT mb.*, pp.nome AS pai_nome
         FROM modelos_base mb LEFT JOIN produtos_pai pp ON pp.id = mb.produto_pai_id
         WHERE mb.ativo = TRUE AND (mb.produto_pai_id IS NULL OR pp.ativo = TRUE)`
    );
    const [fornecedores] = await db.query('SELECT id, nome FROM fornecedores WHERE ativo = TRUE');
    const fornPorNome = new Map(fornecedores.map(f => [normTexto(f.nome), f]));
    const basesNorm = bases.map(b => ({ b, nome: normTexto(b.nome), tudo: normTexto([b.nome, b.pai_nome, b.marca].filter(Boolean).join(' ')) }));

    // IMEIs que já estão no estoque (uma consulta só para o arquivo inteiro)
    const todosImeis = [...new Set(linhas.flatMap(l => [l.imei, l.imei2])
        .map(v => String(v ?? '').replace(/[\s.\-]/g, '')).filter(Boolean))];
    const jaExiste = new Map();
    if (todosImeis.length) {
        const [dups] = await db.query(
            'SELECT nome, quantidade, imei, imei2 FROM produtos WHERE ativo = TRUE AND (imei IN (?) OR imei2 IN (?))',
            [todosImeis, todosImeis]
        );
        dups.forEach(d => [d.imei, d.imei2].filter(Boolean).forEach(i => jaExiste.set(i, d)));
    }

    const vistosNoArquivo = new Map(); // imei -> número da linha
    return linhas.map((l, i) => {
        const linha = Number(l.linha) || i + 2;
        const r = { linha, ok: false, erro: null, nome: String(l.produto || '').trim(), imei: null, custo: null, quantidade: 1, dados: null };
        const falha = (msg) => { r.erro = msg; return r; };

        const texto = String(l.produto ?? '').trim();
        if (!texto) return falha('Informe o produto (nome da variação do produto pai).');

        // 1) nome igual; 2) todas as palavras digitadas aparecem no nome (precisa dar só 1 resultado)
        const alvo = normTexto(texto);
        let achados = basesNorm.filter(x => x.nome === alvo);
        if (achados.length === 0) {
            const palavras = alvo.split(' ').filter(Boolean);
            achados = basesNorm.filter(x => palavras.every(p => x.tudo.includes(p)));
        }
        if (achados.length === 0) return falha(`Produto "${texto}" não encontrado nos produtos pai. Copie o nome da aba "Produtos (catálogo)".`);
        if (achados.length > 1) {
            const ex = achados.slice(0, 3).map(x => x.b.nome).join(' | ');
            return falha(`Produto "${texto}" bate com ${achados.length} variações (${ex}${achados.length > 3 ? ' ...' : ''}). Escreva o nome completo.`);
        }
        const base = achados[0].b;
        r.nome = base.nome;

        const imei = String(l.imei ?? '').replace(/[\s.\-]/g, '') || null;
        const imei2 = String(l.imei2 ?? '').replace(/[\s.\-]/g, '') || null;
        const serie = String(l.numero_serie ?? '').trim() || null;
        r.imei = imei;

        for (const [rot, v] of [['IMEI 1', imei], ['IMEI 2', imei2]]) {
            if (v && !/^\d{14,16}$/.test(v)) return falha(`${rot} inválido ("${v}"): precisa ter só números (15 dígitos). Dica: deixe a coluna como texto no Excel.`);
        }
        if (base.categoria === 'iphone' && !imei) return falha('Todo iPhone precisa ter pelo menos o IMEI 1 para entrar no estoque.');
        if (imei && imei2 && imei === imei2) return falha('IMEI 1 e IMEI 2 não podem ser iguais.');

        for (const v of [imei, imei2].filter(Boolean)) {
            if (vistosNoArquivo.has(v)) return falha(`IMEI ${v} repetido na planilha (também na linha ${vistosNoArquivo.get(v)}).`);
            const ex = jaExiste.get(v);
            if (ex) return falha(`IMEI ${v} já cadastrado no estoque (${ex.nome}, qtd. ${ex.quantidade}).`);
        }

        const bateria = lerNumero(l.bateria);
        if (bateria !== null && (isNaN(bateria) || bateria < 0 || bateria > 100)) return falha('A bateria deve ser um valor entre 0 e 100%.');
        const custo = lerNumero(l.custo);
        if (custo !== null && (isNaN(custo) || custo < 0)) return falha('Custo inválido.');
        const venda = lerNumero(l.preco_venda);
        if (venda !== null && (isNaN(venda) || venda < 0)) return falha('Preço de venda varejo inválido.');
        const atacado = lerNumero(l.preco_venda_atacado);
        if (atacado !== null && (isNaN(atacado) || atacado < 0)) return falha('Preço de venda atacado inválido.');

        let quantidade = lerNumero(l.quantidade);
        if (quantidade === null) quantidade = 1;
        if (isNaN(quantidade) || quantidade < 1 || !Number.isInteger(quantidade)) return falha('Quantidade inválida (use um número inteiro a partir de 1).');
        if ((imei || imei2 || serie) && quantidade !== 1) return falha('Aparelho com IMEI/serial é uma unidade por linha (quantidade 1).');

        let condicao = base.condicao || 'novo';
        if (String(l.condicao ?? '').trim()) {
            const c = CONDICOES_IMPORTACAO[normTexto(l.condicao)];
            if (!c) return falha(`Condição "${l.condicao}" inválida. Use: Novo, Seminovo excelente, Seminovo bom ou Seminovo regular.`);
            condicao = c;
        }

        let fornecedorId = null;
        if (String(l.fornecedor ?? '').trim()) {
            const f = fornPorNome.get(normTexto(l.fornecedor));
            if (!f) return falha(`Fornecedor "${l.fornecedor}" não encontrado. Cadastre em Fornecedores ou deixe em branco.`);
            fornecedorId = f.id;
        }

        [imei, imei2].filter(Boolean).forEach(v => vistosNoArquivo.set(v, linha));

        r.ok = true;
        r.custo = custo || 0;
        r.quantidade = quantidade;
        r.dados = {
            base, condicao, imei, imei2, serie, bateria, quantidade, fornecedorId,
            custo: custo || 0,
            venda: venda === null ? Number(base.preco_venda) || 0 : venda,
            atacado,
            garantia: String(l.garantia ?? '').trim() || null,
            observacoes: String(l.observacoes ?? '').trim() || null
        };
        return r;
    });
}

exports.importar = async (req, res) => {
    const linhas = Array.isArray(req.body && req.body.linhas) ? req.body.linhas : [];
    if (linhas.length === 0) return res.status(400).json({ erro: 'A planilha não tem nenhuma linha preenchida.' });
    if (linhas.length > LIMITE_LINHAS_IMPORTACAO) {
        return res.status(400).json({ erro: `Máximo de ${LIMITE_LINHAS_IMPORTACAO} linhas por importação. Divida a planilha.` });
    }
    const simular = req.body.simular !== false;

    try {
        const resultados = await validarLinhasImportacao(linhas);
        const publico = ({ dados, ...r }) => r;
        const validas = resultados.filter(r => r.ok);

        if (simular) {
            return res.json({ simulacao: true, total: resultados.length, validas: validas.length, resultados: resultados.map(publico) });
        }

        const connection = await db.getConnection();
        let importadas = 0;
        try {
            await connection.beginTransaction();
            for (const r of validas) {
                const d = r.dados;
                const b = d.base;
                const referencia = `Importação de planilha (produto pai: ${b.modelo || b.nome})`;

                // Item sem IMEI/serial de uma variação que já está no estoque: repõe em vez de duplicar
                if (!d.imei && !d.imei2 && !d.serie) {
                    const [existente] = await connection.query(
                        'SELECT id FROM produtos WHERE modelo_base_id = ? AND ativo = TRUE AND imei IS NULL ORDER BY id LIMIT 1', [b.id]
                    );
                    if (existente.length > 0) {
                        await connection.query(
                            'UPDATE produtos SET quantidade = quantidade + ?, preco_custo = IF(? > 0, ?, preco_custo), fornecedor_id = COALESCE(?, fornecedor_id) WHERE id = ?',
                            [d.quantidade, d.custo, d.custo, d.fornecedorId, existente[0].id]
                        );
                        await connection.query(
                            `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                             VALUES (?, 'ajuste_manual', ?, ?, ?)`,
                            [existente[0].id, d.quantidade, referencia, req.user?.id || null]
                        );
                        importadas++;
                        continue;
                    }
                }

                const categoria = normalizarCategoria(b.categoria);
                const [ins] = await connection.query(
                    `INSERT INTO produtos
                        (nome, categoria, marca, modelo, imei, imei2, numero_serie, bateria, garantia, condicao,
                         quantidade, estoque_minimo, preco_custo, preco_venda, preco_venda_atacado, origem, observacoes, modelo_base_id, fornecedor_id)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?, ?)`,
                    [b.nome, categoria, b.marca || null, b.modelo || null, d.imei, d.imei2, d.serie, d.bateria, d.garantia, d.condicao,
                     d.quantidade, usaEstoqueMinimo(categoria) ? 2 : 0, d.custo, d.venda, d.atacado, d.observacoes, b.id, d.fornecedorId]
                );
                await connection.query(
                    `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                     VALUES (?, 'ajuste_manual', ?, ?, ?)`,
                    [ins.insertId, d.quantidade, referencia, req.user?.id || null]
                );
                importadas++;
            }
            await connection.commit();
        } catch (err) {
            await connection.rollback();
            throw err;
        } finally {
            connection.release();
        }

        res.status(201).json({
            simulacao: false,
            total: resultados.length,
            importadas,
            ignoradas: resultados.length - importadas,
            resultados: resultados.map(publico),
            mensagem: `${importadas} linha(s) importada(s) para o estoque.` +
                (resultados.length > importadas ? ` ${resultados.length - importadas} com erro ficaram de fora.` : '')
        });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao importar a planilha', detalhe: err.message });
    }
};

// Editar produto
exports.editar = async (req, res) => {
    try {
        const {
            nome, categoria, marca, modelo, condicao,
            quantidade, estoque_minimo, preco_venda, observacoes
        } = req.body;

        const c = lerCamposDoProduto(req.body);
        if (c.erro) return res.status(400).json({ erro: c.erro });

        if (await imeiJaCadastrado(c.imei, c.imei2, req.params.id)) {
            return res.status(400).json({ erro: 'Já existe outro produto ativo cadastrado com esse IMEI' });
        }

        const [atual] = await db.query('SELECT quantidade FROM produtos WHERE id = ?', [req.params.id]);
        if (atual.length === 0) return res.status(404).json({ erro: 'Produto não encontrado' });
        const diferenca = Number(quantidade) - Number(atual[0].quantidade);

        const categoriaFinal = normalizarCategoria(categoria);
        await db.query(
            `UPDATE produtos SET nome=?, categoria=?, marca=?, modelo=?, imei=?, imei2=?, numero_serie=?, bateria=?,
             garantia=?, condicao=?, quantidade=?, estoque_minimo=?, preco_custo=?, preco_venda=?, preco_venda_atacado=?,
             observacoes=?, fornecedor_id=? WHERE id=?`,
            [nome, categoriaFinal, marca || null, modelo || null, c.imei, c.imei2, c.numero_serie, c.bateria,
             c.garantia, condicao || 'novo', quantidade, usaEstoqueMinimo(categoriaFinal) ? (estoque_minimo ?? 2) : 0,
             c.custo, preco_venda, c.atacado, observacoes || null, c.fornecedor_id, req.params.id]
        );

        // Se a quantidade mudou na edição manual, registra no histórico
        // para não perder o rastro de por que o estoque mudou.
        if (diferenca !== 0) {
            await db.query(
                `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                 VALUES (?, 'ajuste_manual', ?, 'Ajuste manual via edição do produto', ?)`,
                [req.params.id, diferenca, req.user?.id || null]
            );
        }

        res.json({ mensagem: 'Produto atualizado com sucesso' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao atualizar produto', detalhe: err.message });
    }
};

// Inativar produto (exclusão lógica, mantém histórico de pedidos)
exports.remover = async (req, res) => {
    try {
        await db.query('UPDATE produtos SET ativo = FALSE WHERE id = ?', [req.params.id]);
        res.json({ mensagem: 'Produto removido do estoque' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao remover produto', detalhe: err.message });
    }
};

// Histórico de todas as entradas/saídas deste produto (compra, venda, troca, ajuste)
exports.historico = async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT em.*, u.nome AS usuario_nome
            FROM estoque_movimentos em
            LEFT JOIN usuarios u ON u.id = em.usuario_id
            WHERE em.produto_id = ?
            ORDER BY em.criado_em DESC
        `, [req.params.id]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao buscar histórico', detalhe: err.message });
    }
};
