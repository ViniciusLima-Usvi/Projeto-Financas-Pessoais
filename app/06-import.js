      function normalizeImportHeader(value) {
        return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .toLowerCase().replace(/[^a-z0-9]+/g, "");
      }

      function findImportColumn(headers, aliases) {
        const normalizedHeaders = headers.map(normalizeImportHeader);
        const normalizedAliases = aliases.map(normalizeImportHeader);
        for (const alias of normalizedAliases) {
          const exact = normalizedHeaders.indexOf(alias);
          if (exact >= 0) return exact;
        }
        for (const alias of normalizedAliases.sort((a, b) => b.length - a.length)) {
          if (alias.length < 5) continue;
          const match = normalizedHeaders.findIndex((header) => header.includes(alias));
          if (match >= 0) return match;
        }
        return null;
      }

      function configureImportColumn(selectId, columns, selectedIndex) {
        const select = document.getElementById(selectId);
        select.options.length = 0;
        const emptyOption = document.createElement("option");
        emptyOption.value = "";
        emptyOption.textContent = "— Não selecionar —";
        select.appendChild(emptyOption);
        columns.forEach((column, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = (index + 1) + ". " + (column || "(sem título)");
          select.appendChild(option);
        });
        select.value = selectedIndex === null ? "" : String(selectedIndex);
      }

      function getImportColumnMapping(headers) {
        return {
          date: findImportColumn(headers, ["data", "date", "data do lancamento", "data da transacao", "data movimento", "transaction date"]),
          description: findImportColumn(headers, ["descricao", "description", "historico", "detalhe", "memo", "observacao", "motivo", "item"]),
          income: findImportColumn(headers, ["receitas", "receita", "credito", "creditos", "entrada", "valor recebido", "valor credito", "income"]),
          expense: findImportColumn(headers, ["despesas", "despesa", "debito", "debitos", "saida", "valor gasto", "valor debito", "expense"]),
          counterparty: findImportColumn(headers, ["quem", "favorecido", "beneficiario", "destinatario", "pagador", "estabelecimento", "fornecedor", "cliente", "payee"]),
          payment: findImportColumn(headers, ["pagamento", "forma de pagamento", "meio de pagamento", "metodo de pagamento", "payment method"]),
          category: findImportColumn(headers, ["categoria", "category", "classificacao", "classe"])
        };
      }

      function getSelectedImportSheets() {
        if (!importPreviewData) return [];
        const selected = document.getElementById("import-sheet").value;
        if (selected === "all") return importPreviewData.sheets.filter((sheet) => sheet.compatible);
        const index = Number(selected);
        return Number.isInteger(index) && importPreviewData.sheets[index]
          ? [importPreviewData.sheets[index]]
          : [];
      }

      function configureImportMapping(columns) {
        const mapping = getImportColumnMapping(columns);
        configureImportColumn("import-date-column", columns, mapping.date);
        configureImportColumn("import-description-column", columns, mapping.description);
        configureImportColumn("import-income-column", columns, mapping.income);
        configureImportColumn("import-expense-column", columns, mapping.expense);
        configureImportColumn("import-counterparty-column", columns, mapping.counterparty);
        configureImportColumn("import-payment-column", columns, mapping.payment);
        configureImportColumn("import-category-column", columns, mapping.category);
      }

      function updateImportSheetSelection() {
        const selectedSheets = getSelectedImportSheets();
        const sheet = selectedSheets[0] || (importPreviewData && importPreviewData.sheets[0]);
        configureImportMapping(sheet ? sheet.columns : []);
        renderImportPreview();
      }

      function openImportPreview(file, preview) {
        const sheets = Array.isArray(preview.sheets) && preview.sheets.length
          ? preview.sheets
          : [{ name: "Dados", columns: preview.columns, rows: preview.rows, compatible: true }];
        importPreviewData = {
          fileName: file.name,
          sheets
        };
        const sheetField = document.getElementById("import-sheet-field");
        const sheetSelect = document.getElementById("import-sheet");
        const compatibleSheets = sheets.filter((sheet) => sheet.compatible);
        sheetSelect.options.length = 0;
        if (sheets.length > 1 && compatibleSheets.length) {
          const allOption = document.createElement("option");
          allOption.value = "all";
          allOption.textContent = "Todas as abas compatíveis (" + compatibleSheets.length + ")";
          sheetSelect.appendChild(allOption);
        }
        sheets.forEach((sheet, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = sheet.name + (sheet.compatible ? "" : " · cabeçalhos diferentes");
          sheetSelect.appendChild(option);
        });
        sheetField.hidden = sheets.length < 2;
        const defaultSheetIndex = sheets.findIndex((sheet) => sheet.compatible);
        sheetSelect.value = sheets.length > 1 && compatibleSheets.length > 1
          ? "all"
          : String(defaultSheetIndex >= 0 ? defaultSheetIndex : 0);
        document.getElementById("import-file-name").textContent = file.name +
          (sheets.length > 1 ? " · " + sheets.length + " abas detectadas" : "");
        const accountSelect = document.getElementById("import-account");
        accountSelect.options.length = 0;
        state.accounts.forEach((account) => {
          const option = document.createElement("option");
          option.value = account.name;
          option.textContent = account.name;
          accountSelect.appendChild(option);
        });
        if (!state.accounts.length) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "Cadastre uma conta antes de importar";
          accountSelect.appendChild(option);
        }
        const selectedSheets = getSelectedImportSheets();
        configureImportMapping((selectedSheets[0] || sheets[0]).columns);
        document.getElementById("import-default-category").value = "Outros";
        document.getElementById("import-preview-backdrop").classList.add("open");
        renderImportPreview();
        document.getElementById("import-account").focus();
      }

      function closeImportPreview() {
        document.getElementById("import-preview-backdrop").classList.remove("open");
        importPreviewData = null;
        document.getElementById("file-input").value = "";
      }

      async function loadImportFile(file) {
        const extension = file.name.split(".").pop().toLowerCase();
        if (extension !== "xlsx" && extension !== "csv") {
          throw new Error("Selecione uma planilha .xlsx ou um arquivo .csv.");
        }
        if (!file.size) throw new Error("O arquivo está vazio.");
        if (file.size > 5 * 1024 * 1024) throw new Error("O arquivo deve ter no máximo 5 MB.");
        showToast("Lendo " + file.name + "...");
        const preview = await apiUpload("/api/me/import/preview?filename=" + encodeURIComponent(file.name), file);
        if (!Array.isArray(preview.columns) || !Array.isArray(preview.rows)) {
          throw new Error("O servidor retornou uma tabela inválida.");
        }
        openImportPreview(file, preview);
      }

      function importColumnValue(row, selectId) {
        const selected = document.getElementById(selectId).value;
        if (selected === "") return "";
        const index = Number(selected);
        return row[index] === undefined || row[index] === null ? "" : row[index];
      }

      function parseImportDate(value) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100000) {
          return new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000).toISOString().slice(0, 10);
        }
        const text = String(value || "").trim();
        let parts = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
        let year;
        let month;
        let day;
        if (parts) {
          year = Number(parts[1]);
          month = Number(parts[2]);
          day = Number(parts[3]);
        } else {
          parts = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/);
          if (!parts) return "";
          day = Number(parts[1]);
          month = Number(parts[2]);
          year = Number(parts[3]);
        }
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
        return year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
      }

      function parseImportAmount(value) {
        if (typeof value === "number") return Number.isFinite(value) ? Math.abs(value) : NaN;
        let text = String(value === null || value === undefined ? "" : value).trim();
        if (!text || /^[−–—-]+$/.test(text)) return 0;
        const isParenthetical = /^\(.*\)$/.test(text);
        text = text.replace(/[^\d,.-]/g, "");
        if (!/\d/.test(text)) return NaN;
        const lastComma = text.lastIndexOf(",");
        const lastDot = text.lastIndexOf(".");
        if (lastComma >= 0 && lastDot >= 0) {
          if (lastComma > lastDot) text = text.replace(/\./g, "").replace(",", ".");
          else text = text.replace(/,/g, "");
        } else if (lastComma >= 0) {
          text = text.replace(/\./g, "").replace(",", ".");
        } else if ((text.match(/\./g) || []).length > 1) {
          const decimalPosition = text.lastIndexOf(".");
          text = text.slice(0, decimalPosition).replace(/\./g, "") + text.slice(decimalPosition);
        } else if (lastDot >= 0 && text.length - lastDot - 1 === 3) {
          text = text.replace(".", "");
        }
        const amount = Number(text);
        return Number.isFinite(amount) ? Math.abs(isParenthetical ? -amount : amount) : NaN;
      }

      function buildImportedTransactions() {
        const requiredColumns = ["import-date-column", "import-description-column", "import-income-column", "import-expense-column"];
        const selectedSheets = getSelectedImportSheets();
        const rows = selectedSheets.flatMap((sheet) => sheet.rows);
        if (!importPreviewData || requiredColumns.some((id) => document.getElementById(id).value === "")) {
          return { transactions: [], skippedRows: rows.length, missingColumns: true };
        }
        const accountName = document.getElementById("import-account").value;
        const transactions = [];
        let skippedRows = 0;
        rows.forEach((row) => {
          const date = parseImportDate(importColumnValue(row, "import-date-column"));
          const description = String(importColumnValue(row, "import-description-column") || "").trim();
          const income = parseImportAmount(importColumnValue(row, "import-income-column"));
          const expense = parseImportAmount(importColumnValue(row, "import-expense-column"));
          const counterparty = String(importColumnValue(row, "import-counterparty-column") || "").trim();
          const paymentMethod = String(importColumnValue(row, "import-payment-column") || "").trim();
          const mappedCategory = String(importColumnValue(row, "import-category-column") || "").trim();
          const category = mappedCategory || document.getElementById("import-default-category").value;
          if (!date || !description || !Number.isFinite(income) || !Number.isFinite(expense) ||
              description.length > 120 || category.length > 80 || counterparty.length > 120 || paymentMethod.length > 80) {
            skippedRows += 1;
            return;
          }
          if (income <= 0 && expense <= 0) {
            skippedRows += 1;
            return;
          }
          const add = (type, amount) => {
            if (amount <= 0) return;
            transactions.push({
              id: "import-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9),
              description,
              category,
              account: accountName,
              date,
              amount: type === "income" ? amount : -amount,
              type,
              tags: [category],
              counterparty,
              paymentMethod
            });
          };
          add("income", income);
          add("expense", expense);
        });
        return { transactions, skippedRows, missingColumns: false };
      }

      function renderImportPreview() {
        const result = buildImportedTransactions();
        const accountName = document.getElementById("import-account").value;
        const summary = document.getElementById("import-summary");
        const confirmButton = document.getElementById("confirm-import");
        const previewTable = document.getElementById("import-preview-table");
        let message = "";
        if (result.missingColumns) {
          message = "Selecione as colunas obrigatórias: Data, Descrição, Receitas e Despesas.";
        } else if (!accountName) {
          message = "Cadastre uma conta antes de importar movimentações.";
        } else if (!result.transactions.length) {
          message = "Nenhuma movimentação válida foi encontrada. Confira o mapeamento e os valores.";
        } else {
          message = result.transactions.length + (result.transactions.length === 1 ? " movimentação pronta para importar." : " movimentações prontas para importar.");
          if (result.skippedRows) message += " " + result.skippedRows + (result.skippedRows === 1 ? " linha será ignorada por estar vazia ou inválida." : " linhas serão ignoradas por estarem vazias ou inválidas.");
        }
        summary.textContent = message;
        summary.classList.toggle("error", result.missingColumns || !accountName || !result.transactions.length);
        confirmButton.disabled = result.missingColumns || !accountName || !result.transactions.length;
        if (!result.transactions.length) {
          previewTable.innerHTML = '<div class="import-preview-empty">A prévia das movimentações aparecerá aqui.</div>';
          return;
        }
        previewTable.innerHTML = '<table class="import-preview-table"><thead><tr><th>Data</th><th>Descrição</th><th>Tipo</th><th>Valor</th><th>Quem</th><th>Pagamento</th></tr></thead><tbody>' +
          result.transactions.slice(0, 8).map((transaction) =>
            '<tr><td>' + displayDate(transaction.date) + '</td><td>' + escapeHtml(transaction.description) +
            '</td><td>' + (transaction.type === "income" ? "Receita" : "Despesa") + '</td><td class="amount ' +
            (transaction.type === "income" ? "positive" : "negative") + '">' + money(Math.abs(transaction.amount)) +
            '</td><td>' + escapeHtml(transaction.counterparty || "—") + '</td><td>' +
            escapeHtml(transaction.paymentMethod || "—") + '</td></tr>'
          ).join("") + '</tbody></table>' +
          (result.transactions.length > 8 ? '<div class="import-preview-empty">Mostrando 8 de ' + result.transactions.length + ' movimentações.</div>' : "");
      }

      async function confirmImport() {
        const result = buildImportedTransactions();
        if (!result.transactions.length) {
          renderImportPreview();
          return;
        }
        if (!state.accounts.some((account) => account.name === document.getElementById("import-account").value)) {
          showToast("Selecione uma conta válida para vincular as movimentações.");
          renderImportPreview();
          return;
        }
        if (state.transactions.length + result.transactions.length > 5000) {
          showToast("A importação excederia o limite de 5.000 movimentações desta conta.");
          return;
        }
        const importedTags = uniqueNames(result.transactions.map((transaction) => transaction.category));
        const newTags = importedTags.filter((tag) =>
          !state.tags.some((existing) => existing.toLocaleLowerCase("pt-BR") === tag.toLocaleLowerCase("pt-BR"))
        );
        if (state.tags.length + newTags.length > 100) {
          showToast("A importação excederia o limite de 100 tags deste perfil.");
          return;
        }
        const previous = cloneFinance();
        state.tags = state.tags.concat(newTags);
        result.transactions.forEach((transaction) => {
          state.transactions.push(transaction);
          adjustTransactionEffects(transaction, 1);
        });
        document.getElementById("confirm-import").disabled = true;
        if (!await saveState(previous)) {
          renderImportPreview();
          return;
        }
        closeImportPreview();
        renderApplication();
        showToast(result.transactions.length + (result.transactions.length === 1
          ? " movimentação importada." : " movimentações importadas.") +
          (result.skippedRows ? " " + result.skippedRows + (result.skippedRows === 1 ? " linha ignorada." : " linhas ignoradas.") : ""));
      }

