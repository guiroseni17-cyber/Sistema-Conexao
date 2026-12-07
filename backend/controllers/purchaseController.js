const db = require('../config/db');
const { normalizarCategoria } = require('../utils/categorias');

// Erro de regra de negócio: devolve 400 com a mensagem para a tela mostrar
function negocio(mensagem) {
    const e = new Error(mensagem);
    e.statusCode = 400;
    return e;
}

const MSG_IMEI = 'Todo iPhone precisa ter pelo menos o IMEI 1 para entrar no estoque.';

// Lê e valida os campos de aparelho de um item da compra:
// IMEI 1, IMEI 2, número de série, bateria e observações do aparelho.
function lerCamposAparelho(item) {
    const vazio = v => v === undefined || v === null || String(v).trim() === '';
    const texto = v => (vazio(v) ? null : String(v).trim());

    let bateria = null;
    if (!vazio(item.bateria)) {
        bateria = Number(item.bateria);
        if (isNaN(bateria) || bateria < 0 || bateria > 100) {
            throw negocio('A bateria deve ser um valor entre 0 e 100%');
        }
    }
    const imei = texto(item.imei);
    const imei2 = texto(item.imei2);
    if (imei && imei2 && imei === imei2) throw negocio('IMEI 1 e IMEI 2 não podem ser iguais');
    return { imei, imei2, numero_serie: texto(item.numero_serie), bateria, observacoes: texto(item.observacoes) };
}

// Algum dos IMEIs já está em outro produto ativo?
async function imeiJaCadastrado(connection, imei, imei2) {
    const imeis = [imei, imei2].filter(Boolean);
    if (!imeis.length) return null;
    const [dup] = await connection.query(
        'SELECT imei, imei2 FROM produtos WHERE ativo = TRUE AND (imei IN (?) OR imei2 IN (?)) LIMIT 1', [imeis, imeis]
    );
    return dup.length > 0 ? imeis.find(i => i === dup[0].imei || i === dup[0].imei2) : null;
}

exports.listar = async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT c.*, f.nome AS fornecedor_nome
            FROM compras c
            JOIN fornecedores f ON f.id = c.fornecedor_id
            ORDER BY c.criado_em DESC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar compras', detalhe: err.message });
    }
};

exports.buscarPorId = async (req, res) => {
    try {
        const compraId = req.params.id;
        const [compra] = await db.query(`
            SELECT c.*, f.nome AS fornecedor_nome, f.telefone AS fornecedor_telefone
            FROM compras c JOIN fornecedores f ON f.id = c.fornecedor_id
            WHERE c.id = ?
        `, [compraId]);
        if (compra.length === 0) return res.status(404).json({ erro: 'Compra não encontrada' });

        const [itens] = await db.query(`
            SELECT ci.*, p.nome AS produto_nome, p.modelo, p.imei
            FROM compra_itens ci JOIN produtos p ON p.id = ci.produto_id
            WHERE ci.compra_id = ?
        `, [compraId]);

        res.json({ ...compra[0], itens });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao buscar compra', detalhe: err.message });
    }
};

/**
 * Registrar uma compra (mercadoria recebida do fornecedor).
 *
 * Corpo esperado:
 * {
 *   fornecedor_id: 3,
 *   observacoes: "Lote de seminovos",
 *   valor_pago: 0,           // quanto já foi pago na hora (opcional)
 *   itens: [
 *     // Reposição de um produto que já existe no estoque:
 *     { produto_id: 12, quantidade: 5, preco_custo_unitario: 900 },
 *
 *     // Produto novo, criado direto pela compra:
 *     { produto_id: null, quantidade: 1, preco_custo_unitario: 1200,
 *       nome: "iPhone 12 128GB", categoria: "iphone", marca: "Apple",
 *       modelo: "iPhone 12", imei: "123...", condicao: "novo", preco_venda: 1800 }
 *   ]
 * }
 *
 * Itens de MODELO BASE (variações): { modelo_base_id: 7, quantidade, preco_custo_unitario (obrigatório > 0),
 *   imei (opcional), preco_venda (opcional) } — o produto só passa a existir no estoque aqui.
 *
 * Cada item já entra direto no estoque (soma quantidade se o produto existe,
 * cria se não existe) e fica registrado no histórico de movimentações.
 */
exports.criar = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const { fornecedor_id, observacoes, valor_pago, itens } = req.body;

        if (!fornecedor_id || !itens || itens.length === 0) {
            await connection.rollback();
            return res.status(400).json({ erro: 'Fornecedor e ao menos um item comprado são obrigatórios' });
        }

        // Modelo base só vira estoque com custo informado
        for (const item of itens) {
            if (item.modelo_base_id) {
                if (!(Number(item.preco_custo_unitario) > 0)) {
                    await connection.rollback();
                    return res.status(400).json({ erro: 'Informe o valor de custo (maior que zero) para dar entrada em um modelo base' });
                }
                if (!(Number(item.quantidade) > 0)) {
                    await connection.rollback();
                    return res.status(400).json({ erro: 'Informe a quantidade recebida do modelo base' });
                }
            }
        }

        let valorTotal = 0;
        for (const item of itens) {
            valorTotal += Number(item.quantidade) * Number(item.preco_custo_unitario);
        }
        const valorPago = Number(valor_pago || 0);
        const statusPagamento = valorPago <= 0 ? 'pendente' : (valorPago >= valorTotal ? 'pago' : 'parcial');

        const [compraResult] = await connection.query(
            `INSERT INTO compras (fornecedor_id, usuario_id, status_pagamento, valor_total, valor_pago, observacoes)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [fornecedor_id, req.user?.id || null, statusPagamento, valorTotal, valorPago, observacoes || null]
        );
        const compraId = compraResult.insertId;

        for (const item of itens) {
            let produtoId = item.produto_id || null;
            const quantidade = Number(item.quantidade);
            const precoCusto = Number(item.preco_custo_unitario);

            if (item.modelo_base_id) {
                // Entrada de um MODELO BASE: é aqui que ele vira produto de verdade no estoque.
                const [modelos] = await connection.query(
                    'SELECT * FROM modelos_base WHERE id = ? AND ativo = TRUE', [item.modelo_base_id]
                );
                if (modelos.length === 0) {
                    throw new Error(`Modelo base id ${item.modelo_base_id} não encontrado`);
                }
                const m = modelos[0];
                const campos = lerCamposAparelho(item);
                const imei = campos.imei;
                if (m.categoria === 'iphone' && !imei) {
                    throw negocio(`${MSG_IMEI} (${m.nome})`);
                }

                // Aparelho com IMEI/serial é unidade única
                if ((imei || campos.imei2 || campos.numero_serie) && quantidade !== 1) {
                    throw negocio('Item com IMEI ou número de série deve ter quantidade 1');
                }
                const repetido = await imeiJaCadastrado(connection, imei, campos.imei2);
                if (repetido) {
                    throw negocio(`Já existe um produto ativo com o IMEI ${repetido}`);
                }

                // Sem dado de unidade (IMEI, serial, bateria, observação): se esse modelo já virou
                // produto antes, só repõe a quantidade. Com dado de unidade, cria um item próprio.
                const unidadeUnica = imei || campos.imei2 || campos.numero_serie || campos.bateria !== null || campos.observacoes;
                let existente = [];
                if (!unidadeUnica) {
                    [existente] = await connection.query(
                        'SELECT id FROM produtos WHERE modelo_base_id = ? AND ativo = TRUE AND imei IS NULL ORDER BY id LIMIT 1 FOR UPDATE',
                        [m.id]
                    );
                }

                if (existente.length > 0) {
                    produtoId = existente[0].id;
                    await connection.query(
                        'UPDATE produtos SET quantidade = quantidade + ?, preco_custo = ?, fornecedor_id = ? WHERE id = ?',
                        [quantidade, precoCusto, fornecedor_id, produtoId]
                    );
                } else {
                    const precoVenda = Number(item.preco_venda) > 0 ? Number(item.preco_venda) : Number(m.preco_venda || 0);
                    const [novoProduto] = await connection.query(
                        `INSERT INTO produtos (nome, categoria, marca, modelo, imei, imei2, numero_serie, bateria, condicao, quantidade, estoque_minimo,
                                               preco_custo, preco_venda, origem, observacoes, modelo_base_id, fornecedor_id)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? IN ('acessorio', 'blindagem'), 2, 0), ?, ?, 'compra', ?, ?, ?)`,
                        [m.nome, m.categoria, m.marca, m.modelo, imei, campos.imei2, campos.numero_serie, campos.bateria, m.condicao, quantidade, m.categoria,
                         precoCusto, precoVenda, campos.observacoes, m.id, fornecedor_id]
                    );
                    produtoId = novoProduto.insertId;
                }
            } else if (produtoId) {
                // Repondo um produto que já existe: soma a quantidade e
                // atualiza o custo para o valor mais recente pago.
                const [existe] = await connection.query(
                    'SELECT id, nome, categoria FROM produtos WHERE id = ? FOR UPDATE', [produtoId]
                );
                if (existe.length === 0) {
                    throw negocio(`Produto id ${produtoId} não encontrado`);
                }
                if (existe[0].categoria === 'iphone') {
                    throw negocio(`${MSG_IMEI} Para ${existe[0].nome}, dê entrada pelo produto pai ou como produto avulso, informando o IMEI.`);
                }
                await connection.query(
                    'UPDATE produtos SET quantidade = quantidade + ?, preco_custo = ?, fornecedor_id = ? WHERE id = ?',
                    [quantidade, precoCusto, fornecedor_id, produtoId]
                );
            } else {
                // Produto novo, cadastrado direto pela compra
                if (!item.nome) {
                    throw negocio('Item sem produto existente precisa ter um nome para ser cadastrado');
                }
                const campos = lerCamposAparelho(item);
                if (normalizarCategoria(item.categoria) === 'iphone' && !campos.imei) {
                    throw negocio(`${MSG_IMEI} (${item.nome})`);
                }
                if ((campos.imei || campos.imei2 || campos.numero_serie) && quantidade !== 1) {
                    throw negocio('Item com IMEI ou número de série deve ter quantidade 1');
                }
                const repetido = await imeiJaCadastrado(connection, campos.imei, campos.imei2);
                if (repetido) {
                    throw negocio(`Já existe um produto ativo com o IMEI ${repetido}`);
                }
                const [novoProduto] = await connection.query(
                    `INSERT INTO produtos (nome, categoria, marca, modelo, imei, imei2, numero_serie, bateria, condicao, quantidade,
                                           preco_custo, preco_venda, origem, observacoes, fornecedor_id)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?)`,
                    [
                        item.nome, normalizarCategoria(item.categoria), item.marca || null, item.modelo || null,
                        campos.imei, campos.imei2, campos.numero_serie, campos.bateria, item.condicao || 'novo', quantidade,
                        precoCusto, item.preco_venda || 0, campos.observacoes, fornecedor_id
                    ]
                );
                produtoId = novoProduto.insertId;
            }

            await connection.query(
                'INSERT INTO compra_itens (compra_id, produto_id, quantidade, preco_custo_unitario) VALUES (?, ?, ?, ?)',
                [compraId, produtoId, quantidade, precoCusto]
            );

            await connection.query(
                `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                 VALUES (?, 'entrada_compra', ?, ?, ?)`,
                [produtoId, quantidade, `Compra #${compraId}`, req.user?.id || null]
            );
        }

        await connection.commit();
        res.status(201).json({
            id: compraId,
            valor_total: valorTotal,
            valor_pago: valorPago,
            status_pagamento: statusPagamento,
            mensagem: 'Compra registrada. Estoque atualizado.'
        });
    } catch (err) {
        await connection.rollback();
        if (err.statusCode) return res.status(err.statusCode).json({ erro: err.message });
        res.status(500).json({ erro: 'Erro ao registrar compra', detalhe: err.message });
    } finally {
        connection.release();
    }
};

// Registra um pagamento (total ou parcial) para o fornecedor
exports.registrarPagamento = async (req, res) => {
    try {
        const { valor } = req.body;
        const compraId = req.params.id;
        const valorPagoAgora = Number(valor || 0);
        if (valorPagoAgora <= 0) {
            return res.status(400).json({ erro: 'Informe um valor de pagamento maior que zero' });
        }

        const [rows] = await db.query('SELECT valor_total, valor_pago FROM compras WHERE id = ?', [compraId]);
        if (rows.length === 0) return res.status(404).json({ erro: 'Compra não encontrada' });

        const novoValorPago = Number(rows[0].valor_pago) + valorPagoAgora;
        const status = novoValorPago >= Number(rows[0].valor_total) ? 'pago' : 'parcial';

        await db.query('UPDATE compras SET valor_pago = ?, status_pagamento = ? WHERE id = ?', [novoValorPago, status, compraId]);
        res.json({ mensagem: 'Pagamento registrado', valor_pago: novoValorPago, status_pagamento: status });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao registrar pagamento', detalhe: err.message });
    }
};

// Cancela a compra: retira do estoque o que ela havia adicionado.
// Se o estoque já não tiver quantidade suficiente (produto já foi vendido),
// a operação é bloqueada para não deixar o estoque negativo.
exports.cancelar = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const compraId = req.params.id;

        const [compraRows] = await connection.query('SELECT status FROM compras WHERE id = ? FOR UPDATE', [compraId]);
        if (compraRows.length === 0) {
            await connection.rollback();
            return res.status(404).json({ erro: 'Compra não encontrada' });
        }
        if (compraRows[0].status === 'cancelada') {
            await connection.rollback();
            return res.status(400).json({ erro: 'Compra já está cancelada' });
        }

        const [itens] = await connection.query('SELECT produto_id, quantidade FROM compra_itens WHERE compra_id = ?', [compraId]);
        for (const item of itens) {
            const [produto] = await connection.query('SELECT quantidade FROM produtos WHERE id = ? FOR UPDATE', [item.produto_id]);
            if (produto.length && produto[0].quantidade < item.quantidade) {
                throw new Error(`Não é possível cancelar: parte do produto id ${item.produto_id} já foi vendida`);
            }
            await connection.query('UPDATE produtos SET quantidade = quantidade - ? WHERE id = ?', [item.quantidade, item.produto_id]);
            await connection.query(
                `INSERT INTO estoque_movimentos (produto_id, tipo, quantidade, referencia, usuario_id)
                 VALUES (?, 'ajuste_manual', ?, ?, ?)`,
                [item.produto_id, -item.quantidade, `Cancelamento da Compra #${compraId}`, req.user?.id || null]
            );
        }

        await connection.query('UPDATE compras SET status = "cancelada" WHERE id = ?', [compraId]);
        await connection.commit();
        res.json({ mensagem: 'Compra cancelada e estoque estornado.' });
    } catch (err) {
        await connection.rollback();
        res.status(500).json({ erro: 'Erro ao cancelar compra', detalhe: err.message });
    } finally {
        connection.release();
    }
};
