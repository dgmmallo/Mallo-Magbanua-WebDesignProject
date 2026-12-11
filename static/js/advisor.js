// Advisor pages: dashboard (summary, risk chart, filterable trainee table) and review queues.
// All data comes from fetch() calls to /api/advisor/... - no page reloads.
(function () {
  const $ = (id) => document.getElementById(id);
  const RISK_BADGE = { ON_TRACK: "success", BEHIND: "warning", AT_RISK: "danger", COMPLETED: "primary", INACTIVE: "secondary" };
  const RISK_HEX = { ON_TRACK: "#198754", BEHIND: "#ffc107", AT_RISK: "#dc3545", COMPLETED: "#0d6efd", INACTIVE: "#6c757d" };
  const STATUS_BADGE = { SUBMITTED: "secondary", APPROVED: "success", REVISION: "warning" };

  const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // ---------------------------------------------------------------- dashboard
  let riskChart = null;

  async function loadSummary() {
    const s = await apiFetch("/api/advisor/summary/");
    $("stat-trainees").textContent = s.trainees;
    $("stat-logs").textContent = s.pending_logs;
    $("stat-reports").textContent = s.pending_reports;
    $("stat-risk").textContent = s.risk.AT_RISK;

    const keys = Object.keys(s.risk);
    if (riskChart) riskChart.destroy();
    riskChart = new Chart($("risk-chart"), {
      type: "doughnut",
      data: {
        labels: keys.map((k) => `${s.risk_labels[k]} (${s.risk[k]})`),
        datasets: [{ data: keys.map((k) => s.risk[k]), backgroundColor: keys.map((k) => RISK_HEX[k]) }],
      },
      options: { plugins: { legend: { position: "bottom" } } },
    });
  }

  function traineeRow(t) {
    const tr = el("tr");
    const nameCell = el("td");
    nameCell.append(el("div", "fw-semibold", t.name), el("div", "small text-muted", t.username));

    const bar = el("div", "progress-bar", `${t.progress_percent}%`);
    bar.style.width = `${t.progress_percent}%`;
    const prog = el("div", "progress");
    prog.style.minWidth = "120px";
    prog.setAttribute("role", "progressbar");
    prog.setAttribute("aria-valuenow", t.progress_percent);
    prog.setAttribute("aria-valuemin", "0");
    prog.setAttribute("aria-valuemax", "100");
    prog.append(bar);
    const progCell = el("td");
    progCell.append(prog);

    const riskCell = el("td");
    riskCell.append(el("span", `badge text-bg-${RISK_BADGE[t.risk] || "secondary"}`, t.risk_display));

    tr.append(
      nameCell,
      el("td", "", t.company),
      el("td", "", `${t.rendered_hours} / ${t.required_hours} h`),
      progCell,
      riskCell,
      el("td", "", `${t.pending_logs} logs · ${t.pending_reports} reports`),
    );
    return tr;
  }

  async function loadTrainees() {
    const params = new URLSearchParams({ risk: $("filter-risk").value, q: $("filter-q").value.trim() });
    const exportLink = $("export-link");
    if (exportLink) exportLink.href = `/advisor/export/hours.csv?${params}`;   // export matches the current filter
    const { trainees } = await apiFetch(`/api/advisor/trainees/?${params}`);
    const body = $("trainee-body");
    if (!trainees.length) {
      const tr = el("tr");
      const td = el("td", "text-center text-muted py-4", "No trainees match this filter.");
      td.colSpan = 6;
      tr.append(td);
      body.replaceChildren(tr);
    } else {
      body.replaceChildren(...trainees.map(traineeRow));
    }
  }

  async function initDashboard() {
    try {
      await Promise.all([loadSummary(), loadTrainees(), loadUnassigned()]);
    } catch (err) {
      showToast(err.message, "danger");
    }
    initAssign();
    const refresh = async () => { try { await loadTrainees(); } catch (err) { showToast(err.message, "danger"); } };
    $("filter-risk").addEventListener("change", refresh);
    $("filter-q").addEventListener("input", debounce(refresh));
  }

  // ---------------------------------------------------------------- assign unassigned students
  const todayISO = () => new Date().toLocaleDateString("sv-SE");           // YYYY-MM-DD, local time
  const addDaysISO = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
  let companies = [];
  let assignModal = null;

  function option(value, label) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;                                                 // textContent => XSS-safe
    return o;
  }

  function unassignedRow(s) {
    const row = el("li", "list-group-item d-flex justify-content-between align-items-center");
    const left = el("div");
    left.append(el("div", "fw-semibold", s.name), el("div", "small text-muted", `${s.username} · registered ${s.joined}`));
    const btn = el("button", "btn btn-sm btn-ojt", "Assign to me");
    btn.type = "button";
    btn.addEventListener("click", () => openAssign(s));
    row.append(left, btn);
    return row;
  }

  async function loadUnassigned() {
    const data = await apiFetch("/api/advisor/unassigned/");
    companies = data.companies;
    $("unassigned-count").textContent = data.students.length;
    $("unassigned-list").replaceChildren(
      ...(data.students.length ? data.students.map(unassignedRow) : [el("li", "list-group-item text-muted", "No unassigned students.")]),
    );
  }

  function openAssign(student) {
    const form = $("assign-form");
    form.reset();
    clearFieldErrors(form);
    form.student_id.value = student.id;
    $("assign-student-name").textContent = `${student.name} (${student.username})`;
    form.company_id.replaceChildren(option("", "Choose a company…"), ...companies.map((c) => option(c.id, c.name)), option("NEW", "+ Add a new company…"));
    $("new-company-group").classList.add("d-none");
    form.required_hours.value = 300;
    form.start_date.value = todayISO();
    form.end_date.value = addDaysISO(todayISO(), 84);                      // about 12 weeks
    assignModal.show();
  }

  function initAssign() {
    const form = $("assign-form");
    if (!form) return;
    assignModal = new bootstrap.Modal($("assign-modal"));
    form.company_id.addEventListener("change", () => {
      $("new-company-group").classList.toggle("d-none", form.company_id.value !== "NEW");
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearFieldErrors(form);
      const choice = form.company_id.value;
      const errors = {};                                                    // layer 1: browser
      if (!choice) errors.company_id = ["Choose a company."];
      if (choice === "NEW" && !form.company_name.value.trim()) errors.company_name = ["Enter the company name."];
      const hours = Number(form.required_hours.value);
      if (!Number.isInteger(hours) || hours < 1 || hours > 2000) errors.required_hours = ["Enter 1 to 2000 hours."];
      if (!form.start_date.value) errors.start_date = ["Choose a start date."];
      if (!form.end_date.value) errors.end_date = ["Choose an end date."];
      else if (form.start_date.value && form.end_date.value < form.start_date.value) errors.end_date = ["End date must be on or after the start date."];
      if (Object.keys(errors).length) { showFieldErrors(form, errors); return; }

      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await apiFetch("/api/advisor/assign/", {
          method: "POST",
          body: {
            student_id: Number(form.student_id.value),
            company_id: choice === "NEW" ? null : Number(choice),
            company_name: choice === "NEW" ? form.company_name.value.trim() : "",
            supervisor_name: form.supervisor_name.value.trim(),
            required_hours: hours,
            start_date: form.start_date.value,
            end_date: form.end_date.value,
          },
        });
        assignModal.hide();
        showToast("Student assigned to you.", "success");
        await Promise.all([loadUnassigned(), loadTrainees(), loadSummary()]);
      } catch (err) {                                                       // layer 2: server
        if (err.errors) showFieldErrors(form, err.errors);
        showToast(err.message, "danger");
        if (err.errors && err.errors.student_id) { assignModal.hide(); loadUnassigned().catch(() => {}); }
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ---------------------------------------------------------------- reviews
  function reviewCard(kind, item) {
    const card = el("div", "card mb-3");
    const body = el("div", "card-body");
    const head = el("div", "d-flex justify-content-between align-items-start mb-2");
    const title = el("div");
    title.append(el("div", "fw-semibold", item.student), el("div", "small text-muted", item.company));
    const when = kind === "log" ? item.log_date : `Week of ${item.week_start}`;
    const right = el("div", "text-end");
    right.append(el("div", "small", when), el("span", `badge text-bg-${STATUS_BADGE[item.status] || "secondary"}`, item.status_display));
    head.append(title, right);
    body.append(head);

    if (kind === "log") {
      body.append(el("p", "mb-1", item.activities));
      if (item.learnings) body.append(el("p", "small text-muted mb-2", `Learnings: ${item.learnings}`));
    } else {
      const a = el("a", "btn btn-sm btn-outline-secondary mb-2", "Download PDF");
      a.href = `/advisor/reports/${Number(item.id)}/download/`;
      body.append(a);
    }

    if (item.status === "SUBMITTED") {
      const group = el("div", "mb-2");
      const ta = el("textarea", "form-control");
      ta.rows = 2;
      ta.maxLength = 1000;
      ta.placeholder = "Comment (required if requesting revision)";
      ta.setAttribute("aria-label", "Comment");
      const fb = el("div", "invalid-feedback");
      group.append(ta, fb);

      const approve = el("button", "btn btn-sm btn-success me-2", "Approve");
      const revise = el("button", "btn btn-sm btn-outline-warning", "Request revision");
      approve.type = revise.type = "button";
      const buttons = [approve, revise];
      approve.addEventListener("click", () => submitReview(kind, item.id, "APPROVED", ta, fb, buttons));
      revise.addEventListener("click", () => submitReview(kind, item.id, "REVISION", ta, fb, buttons));
      body.append(group, approve, revise);
    } else if (item.advisor_comment) {
      body.append(el("p", "small fst-italic mb-0", `Your comment: ${item.advisor_comment}`));
    }
    card.append(body);
    return card;
  }

  async function submitReview(kind, id, decision, textarea, feedback, buttons) {
    textarea.classList.remove("is-invalid");
    feedback.textContent = "";
    const comment = textarea.value.trim();
    if (decision === "REVISION" && !comment) {                      // layer 1: browser
      textarea.classList.add("is-invalid");
      feedback.textContent = "Add a comment explaining what to fix.";
      return;
    }
    buttons.forEach((b) => (b.disabled = true));
    try {
      await apiFetch(`/api/advisor/${kind}s/${Number(id)}/review/`, { method: "POST", body: { decision, comment } });
      showToast(decision === "APPROVED" ? "Approved." : "Sent back for revision.", "success");
      await loadQueues();
    } catch (err) {                                                  // layer 2: server
      buttons.forEach((b) => (b.disabled = false));
      if (err.errors && err.errors.comment) {
        textarea.classList.add("is-invalid");
        feedback.textContent = err.errors.comment.join(" ");
      }
      showToast(err.message, "danger");
    }
  }

  async function loadQueue(kind) {
    const status = $("review-status").value;
    const data = await apiFetch(`/api/advisor/${kind}s/?status=${encodeURIComponent(status)}`);
    const items = data[`${kind}s`];
    const holder = $(`review-${kind}s`);
    holder.replaceChildren(...(items.length ? items.map((i) => reviewCard(kind, i)) : [el("p", "text-muted", "Nothing to show here.")]));
    $(`count-${kind}s`).textContent = items.length;
  }

  async function loadQueues() {
    try { await Promise.all([loadQueue("log"), loadQueue("report")]); } catch (err) { showToast(err.message, "danger"); }
  }

  function initReviews() {
    loadQueues();
    $("review-status").addEventListener("change", loadQueues);
  }

  document.addEventListener("DOMContentLoaded", () => {
    if ($("trainee-body")) initDashboard();
    if ($("review-status")) initReviews();
  });
})();
