const db = require('../config/db');

exports.listar = async (req, res) => {
    try {
        const { busca } = req.query;
        let sql = 'SELECT * FROM fornecedores WHERE ativo = TRUE';
        const params = [];
        if (busca) {
            sql += ' AND (nome LIKE ? OR telefone LIKE ? OR cnpj_cpf LIKE ?)';
            params.push(`%${busca}%`, `%${busca}%`, `%${busca}%`);
        }
        sql += ' ORDER BY nome ASC';
        const [rows] = await db.query(sql, params);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao listar fornecedores', detalhe: err.message });
    }
};

exports.buscarPorId = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM fornecedores WHERE id = ?', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ erro: 'Fornecedor não encontrado' });
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao buscar fornecedor', detalhe: err.message });
    }
};

exports.criar = async (req, res) => {
    try {
        const { nome, telefone, cnpj_cpf, email, endereco, observacoes } = req.body;
        if (!nome) return res.status(400).json({ erro: 'Nome é obrigatório' });

        const [result] = await db.query(
            'INSERT INTO fornecedores (nome, telefone, cnpj_cpf, email, endereco, observacoes) VALUES (?, ?, ?, ?, ?, ?)',
            [nome, telefone, cnpj_cpf, email, endereco, observacoes]
        );
        res.status(201).json({ id: result.insertId, mensagem: 'Fornecedor cadastrado com sucesso' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao cadastrar fornecedor', detalhe: err.message });
    }
};

exports.editar = async (req, res) => {
    try {
        const { nome, telefone, cnpj_cpf, email, endereco, observacoes } = req.body;
        await db.query(
            'UPDATE fornecedores SET nome=?, telefone=?, cnpj_cpf=?, email=?, endereco=?, observacoes=? WHERE id=?',
            [nome, telefone, cnpj_cpf, email, endereco, observacoes, req.params.id]
        );
        res.json({ mensagem: 'Fornecedor atualizado com sucesso' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao atualizar fornecedor', detalhe: err.message });
    }
};

exports.remover = async (req, res) => {
    try {
        await db.query('UPDATE fornecedores SET ativo = FALSE WHERE id = ?', [req.params.id]);
        res.json({ mensagem: 'Fornecedor removido' });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao remover fornecedor', detalhe: err.message });
    }
};

/**
 * POST /api/fornecedores/de-cliente  { cliente_id }
 * Registra um cliente já cadastrado como fornecedor (para entradas de aparelho que o cliente vendeu à loja).
 * Se esse cliente já virou fornecedor antes, reaproveita o mesmo cadastro (não duplica).
 */
exports.deCliente = async (req, res) => {
    try {
        const clienteId = Number(req.body.cliente_id);
        if (!clienteId) return res.status(400).json({ erro: 'Informe o cliente' });

        const [clientes] = await db.query('SELECT * FROM clientes WHERE id = ?', [clienteId]);
        if (clientes.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado' });
        const c = clientes[0];

        const marca = `[cliente:${c.id}]`;
        const documento = String(c.cpf_cnpj || '').replace(/\D/g, '');

        // 1) já foi registrado a partir deste cliente; 2) mesmo CPF/CNPJ; 3) mesmo nome
        let existente = null;
        const [porMarca] = await db.query('SELECT * FROM fornecedores WHERE observacoes LIKE ? LIMIT 1', [`%${marca}%`]);
        existente = porMarca[0] || null;
        if (!existente && documento) {
            const [porDoc] = await db.query(
                `SELECT * FROM fornecedores WHERE REPLACE(REPLACE(REPLACE(REPLACE(cnpj_cpf, '.', ''), '-', ''), '/', ''), ' ', '') = ? LIMIT 1`,
                [documento]
            );
            existente = porDoc[0] || null;
        }
        if (!existente) {
            const [porNome] = await db.query('SELECT * FROM fornecedores WHERE LOWER(TRIM(nome)) = LOWER(TRIM(?)) LIMIT 1', [c.nome]);
            existente = porNome[0] || null;
        }

        if (existente) {
            // Se tinha sido removido da lista de fornecedores, volta a aparecer
            if (!existente.ativo) await db.query('UPDATE fornecedores SET ativo = TRUE WHERE id = ?', [existente.id]);
            return res.json({ id: existente.id, nome: existente.nome, ja_existia: true });
        }

        const endereco = [
            [c.endereco, c.numero].filter(Boolean).join(', '),
            c.complemento, c.bairro,
            [c.cidade, c.estado].filter(Boolean).join('/')
        ].filter(Boolean).join(' - ') || null;

        const [result] = await db.query(
            'INSERT INTO fornecedores (nome, telefone, cnpj_cpf, email, endereco, observacoes) VALUES (?, ?, ?, ?, ?, ?)',
            [c.nome, c.celular || c.telefone || null, c.cpf_cnpj || null, c.email || null, endereco, `Cliente cadastrado também como fornecedor ${marca}`]
        );
        res.status(201).json({ id: result.insertId, nome: c.nome, ja_existia: false });
    } catch (err) {
        res.status(500).json({ erro: 'Erro ao registrar cliente como fornecedor', detalhe: err.message });
    }
};
