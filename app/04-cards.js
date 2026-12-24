      function openCreditCardModal(cardId) {
        editingCardId = cardId ? String(cardId) : null;
        const card = editingCardId ? getCardById(editingCardId) : null;
        if (editingCardId && !card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        const hasActivity = Boolean(card && (
          state.cardInvoices.some((invoice) => String(invoice.cardId) === String(card.id)) ||
          state.transactions.some((item) => String(item.cardId) === String(card.id))
        ));
        document.getElementById("credit-card-modal-title").textContent = card ? "Editar cartão" : "Adicionar cartão";
        document.getElementById("credit-card-modal-subtitle").textContent = card
          ? "Atualize os dados do cartão."
          : "Cadastre os dados do cartão e escolha como acompanhar a fatura.";
        document.getElementById("credit-card-name").value = card ? card.name : "";
        setMoneyInput("credit-card-limit", card ? card.limit : "");
        document.getElementById("credit-card-closing-day").value = card ? card.closingDay : "1";
        document.getElementById("credit-card-due-day").value = card ? card.dueDay : "10";
        const modeSelect = document.getElementById("credit-card-mode");
        modeSelect.value = card ? card.mode : "tracked";
        modeSelect.disabled = hasActivity;
        document.getElementById("save-credit-card").textContent = card ? "Salvar alterações" : "Adicionar cartão";
        document.getElementById("credit-card-modal-backdrop").classList.add("open");
        document.getElementById("credit-card-name").focus();
      }

      function closeCreditCardModal() {
        document.getElementById("credit-card-modal-backdrop").classList.remove("open");
        document.getElementById("credit-card-form").reset();
        document.getElementById("credit-card-mode").disabled = false;
        editingCardId = null;
      }

      async function saveCreditCard(event) {
        event.preventDefault();
        const name = document.getElementById("credit-card-name").value.trim();
        const limit = readMoneyInput("credit-card-limit");
        const closingDay = Number(document.getElementById("credit-card-closing-day").value);
        const dueDay = Number(document.getElementById("credit-card-due-day").value);
        const mode = document.getElementById("credit-card-mode").value;
        if (!name || name.length > 60 || !Number.isFinite(limit) || limit <= 0 ||
            !Number.isInteger(closingDay) || closingDay < 1 || closingDay > 31 ||
            !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31 ||
            !["tracked", "manual"].includes(mode)) {
          showToast("Confira o nome, limite e dias de fechamento e vencimento.");
          return;
        }
        if (state.cards.some((card) => card.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR") &&
            String(card.id) !== String(editingCardId))) {
          showToast("Já existe um cartão com esse nome.");
          return;
        }
        const previous = cloneFinance();
        const card = editingCardId ? getCardById(editingCardId) : null;
        if (card) {
          const previousName = card.name;
          Object.assign(card, { name, limit, closingDay, dueDay, mode });
          if (previousName !== name) {
            state.transactions.filter((transaction) => String(transaction.cardId) === String(card.id))
              .forEach((transaction) => {
                if (transaction.type === "expense") transaction.account = "Cartão · " + name;
                if (transaction.type === "cardPayment" &&
                    transaction.description.startsWith("Pagamento da fatura · ")) {
                  transaction.description = "Pagamento da fatura · " + name;
                }
              });
          }
        } else {
          state.cards.push({ id: "card-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8), name, limit, closingDay, dueDay, mode });
        }
        if (!await saveState(previous, document.getElementById("save-credit-card"))) return;
        closeCreditCardModal();
        renderApplication();
        showToast(card ? "Cartão atualizado." : "Cartão adicionado.");
      }

      async function deleteCreditCard(cardId) {
        const card = getCardById(cardId);
        if (!card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        const hasActivity = state.cardInvoices.some((invoice) => String(invoice.cardId) === String(card.id)) ||
          state.transactions.some((item) => String(item.cardId) === String(card.id));
        if (hasActivity) {
          showToast("Este cartão tem faturas ou movimentações vinculadas. Remova esses registros antes de excluí-lo.");
          return;
        }
        if (!await confirmAction("Excluir cartão", 'Excluir o cartão "' + card.name + '"?', "Excluir cartão")) return;
        const previous = cloneFinance();
        state.cards = state.cards.filter((item) => String(item.id) !== String(card.id));
        if (!await saveState(previous)) return;
        renderApplication();
        showToast("Cartão excluído.");
      }

      function openManualInvoiceModal(cardId) {
        const card = getCardById(cardId);
        if (!card || card.mode !== "manual") {
          showToast("Este cartão não está configurado para faturas manuais.");
          return;
        }
        manualInvoiceCardId = String(card.id);
        const monthInput = document.getElementById("manual-invoice-month");
        monthInput.value = currentMonthKey();
        updateManualInvoiceAmount();
        document.getElementById("manual-invoice-modal-backdrop").classList.add("open");
        monthInput.focus();
      }

      function updateManualInvoiceAmount() {
        const invoice = state.cardInvoices.find((item) =>
          String(item.cardId) === String(manualInvoiceCardId) &&
          item.month === document.getElementById("manual-invoice-month").value);
        setMoneyInput("manual-invoice-amount", invoice ? invoice.amount : "");
      }

      function closeManualInvoiceModal() {
        document.getElementById("manual-invoice-modal-backdrop").classList.remove("open");
        document.getElementById("manual-invoice-form").reset();
        manualInvoiceCardId = null;
      }

      function renderCardInvoice() {
        const card = getCardById(activeInvoiceCardId);
        if (!card) return;
        const month = document.getElementById("card-invoice-month").value;
        const summary = month ? getCardInvoiceData(card, month) : { total: 0, paid: 0, outstanding: 0, rows: [] };
        document.getElementById("card-invoice-modal-title").textContent = "Fatura · " + card.name;
        document.getElementById("card-invoice-modal-subtitle").textContent =
          (card.mode === "tracked" ? "Compras registradas no aplicativo" : "Total informado manualmente") +
          " · fechamento dia " + card.closingDay + " · vencimento dia " + card.dueDay;
        document.getElementById("card-invoice-total").textContent = money(summary.total);
        document.getElementById("card-invoice-paid").textContent = money(summary.paid);
        document.getElementById("card-invoice-outstanding").textContent = money(summary.outstanding);
        const items = document.getElementById("card-invoice-items");
        items.innerHTML = summary.rows.length
          ? '<table class="transactions-table"><thead><tr><th>Descrição</th><th>Data</th><th>Categoria</th><th style="text-align:right">Valor</th></tr></thead><tbody>' +
            summary.rows.map((row) => '<tr><td>' + escapeHtml(row.description) + '</td><td>' +
              displayDate(escapeHtml(row.date)) + '</td><td>' + escapeHtml(row.category) +
              '</td><td class="amount ' + (row.amount < 0 ? "positive" : "negative") + '">' +
              (row.amount < 0 ? "− " : "") + money(Math.abs(row.amount)) + '</td></tr>').join("") + '</tbody></table>'
          : '<div class="empty-note">Não há compras ou fatura informada para este mês.</div>';
        const payButton = document.getElementById("pay-card-invoice");
        payButton.hidden = summary.outstanding <= 0;
        payButton.disabled = state.accounts.length === 0;
        payButton.title = state.accounts.length ? "" : "Adicione uma conta para registrar o pagamento.";
      }

      function openCardInvoice(cardId) {
        const card = getCardById(cardId);
        if (!card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        activeInvoiceCardId = String(card.id);
        const months = getCardInvoiceMonths(card);
        document.getElementById("card-invoice-month").value = months[0] || currentMonthKey();
        document.getElementById("card-invoice-modal-backdrop").classList.add("open");
        renderCardInvoice();
      }

      function openCardPurchaseModal(cardId) {
        const card = getCardById(cardId);
        if (!card || card.mode !== "tracked") {
          showToast("Este cartão não está configurado para registrar compras.");
          return;
        }
        document.getElementById("entry-expense-source").value = "card";
        openModal("expense");
        document.getElementById("entry-expense-source").value = "card";
        document.getElementById("entry-card").value = String(card.id);
        updateExpensePaymentFields();
        document.getElementById("entry-description").focus();
      }

      function closeCardInvoice() {
        document.getElementById("card-invoice-modal-backdrop").classList.remove("open");
        activeInvoiceCardId = null;
      }

      function openCardPaymentModal() {
        const card = getCardById(activeInvoiceCardId);
        const month = document.getElementById("card-invoice-month").value;
        if (!card || !month || !state.accounts.length) {
          showToast("Cadastre uma conta para registrar o pagamento da fatura.");
          return;
        }
        const outstanding = getCardInvoiceData(card, month).outstanding;
        if (outstanding <= 0) {
          showToast("Esta fatura não tem valor em aberto.");
          return;
        }
        activePaymentCardId = String(card.id);
        activePaymentMonth = month;
        document.getElementById("card-payment-modal-subtitle").textContent =
          "Fatura de " + monthLabel(month) + " do cartão " + card.name + ". O pagamento não será contado como nova despesa.";
        const amountInput = document.getElementById("card-payment-amount");
        setMoneyInput("card-payment-amount", outstanding);
        amountInput.max = outstanding.toFixed(2);
        document.getElementById("card-payment-date").value = localDateValue();
        document.getElementById("card-payment-modal-backdrop").classList.add("open");
        document.getElementById("card-payment-account").focus();
      }

      function closeCardPaymentModal() {
        document.getElementById("card-payment-modal-backdrop").classList.remove("open");
        document.getElementById("card-payment-form").reset();
        activePaymentCardId = null;
        activePaymentMonth = null;
      }

      async function saveManualInvoice(event) {
        event.preventDefault();
        const card = getCardById(manualInvoiceCardId);
        const month = document.getElementById("manual-invoice-month").value;
        const amount = readMoneyInput("manual-invoice-amount");
        if (!card || card.mode !== "manual" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
            !Number.isFinite(amount) || amount <= 0) {
          showToast("Informe um mês e um valor de fatura maior que zero.");
          return;
        }
        const alreadyPaid = state.transactions.reduce((total, transaction) =>
          total + (transaction.type === "cardPayment" &&
            String(transaction.cardId) === String(card.id) &&
            transaction.invoiceMonth === month ? Math.abs(Number(transaction.amount) || 0) : 0), 0);
        if (amount + 0.005 < alreadyPaid) {
          showToast("O total da fatura não pode ficar abaixo do valor que já foi pago.");
          return;
        }
        const previous = cloneFinance();
        const invoice = state.cardInvoices.find((item) =>
          String(item.cardId) === String(card.id) && item.month === month);
        if (invoice) {
          invoice.amount = amount;
        } else {
          state.cardInvoices.push({
            id: "invoice-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
            cardId: String(card.id),
            month,
            amount
          });
        }
        if (!await saveState(previous, document.querySelector("#manual-invoice-form button[type='submit']"))) return;
        closeManualInvoiceModal();
        renderApplication();
        showToast("Fatura salva. Se já havia uma para esse mês, o valor foi atualizado.");
      }

      async function saveCardPayment(event) {
        event.preventDefault();
        const card = getCardById(activePaymentCardId);
        const accountName = document.getElementById("card-payment-account").value;
        const account = state.accounts.find((item) => item.name === accountName);
        const amount = readMoneyInput("card-payment-amount");
        const date = document.getElementById("card-payment-date").value;
        const invoice = card && getCardInvoiceData(card, activePaymentMonth);
        if (!card || !account || !invoice || !Number.isFinite(amount) || amount <= 0 ||
            amount > invoice.outstanding + 0.005 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          showToast("Confira a conta, a data e o valor; o pagamento não pode exceder o saldo em aberto.");
          return;
        }
        const previous = cloneFinance();
        const payment = {
          id: "payment-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
          description: "Pagamento da fatura · " + card.name,
          category: "Pagamento de fatura",
          account: account.name,
          date,
          amount: -amount,
          type: "cardPayment",
          tags: [],
          counterparty: "",
          paymentMethod: "Transferência",
          cardId: String(card.id),
          invoiceMonth: activePaymentMonth
        };
        state.transactions.push(payment);
        adjustTransactionEffects(payment, 1);
        if (!await saveState(previous, document.getElementById("submit-card-payment"))) return;
        closeCardPaymentModal();
        renderApplication();
        renderCardInvoice();
        showToast("Pagamento registrado e debitado da conta.");
      }

