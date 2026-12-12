/**
 * ===================================================
 *  DOCUMENTS & ID GENERATOR MODULE — CTRL Shift ERP
 *  Admit Cards, Official Certificates, and Student ID Cards
 * ===================================================
 */

(function() {
  'use strict';

  var currentWorkflow = null; // 'admit-card' | 'bonafide' | 'tc' | 'character' | 'id-standard' | 'id-parent'
  var selectedStudent = null;
  var timetableRows = [];

  function requireAdmin() {
    // If SchoolApp isn't loaded yet, allow silently (page isn't visible anyway)
    if (!window.SchoolApp) return true;

    // If user is not yet authenticated (auth hasn't resolved), don't block or toast.
    // The navigate() in app.js is the authoritative guard — it already handles
    // the "Access Denied" toast and redirects. requireAdmin() here is a safety
    // net to prevent rendering sensitive DOM content; it should never show its
    // own toast because that creates duplicate toasts on page load.
    if (!SchoolApp.currentUser) return false;

    if (typeof SchoolApp.isAdmin === 'function' && SchoolApp.isAdmin()) return true;
    var user = SchoolApp.currentUser || {};
    if (user.role === 'admin' || user.role === 'superadmin' || user.role === 'principal') return true;
    if (sessionStorage.getItem('isImpersonating') === 'true') return true;
    if (sessionStorage.getItem('erp_user_role') === 'admin') return true;

    // User is authenticated but not admin — log only, no toast (navigate() already toasted)
    console.warn('[DocumentsModule] Access restricted: currentUser is not admin:', user.role);
    return false;
  }

  function escapeHTML(str) {
    if (!str && str !== 0) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getStore() {
    return (window.SchoolApp && SchoolApp.store) || {};
  }

  function getSettings() {
    var store = getStore();
    return store.settings || {};
  }

  function getSchoolName() {
    var s = getSettings();
    var store = getStore();
    return s.schoolName || (s.schoolInfo && s.schoolInfo.name) || (store.matchedSchool && store.matchedSchool.school_name) || 'School';
  }

  function getSchoolLogo() {
    var s = getSettings();
    if (window.SchoolApp && typeof window.SchoolApp.getLogoUrl === 'function') {
      return window.SchoolApp.getLogoUrl(s);
    }
    return s.logoStorageUrl || s.logoUrl || s.schoolLogo || (s.schoolInfo && (s.schoolInfo.logoStorageUrl || s.schoolInfo.logoUrl || s.schoolInfo.schoolLogo)) || '';
  }

  function getPrincipalSignature() {
    var s = getSettings();
    if (window.SchoolApp && typeof window.SchoolApp.getSignatureUrl === 'function') {
      return window.SchoolApp.getSignatureUrl(s);
    }
    return s.principalSignatureStorageUrl || s.principalSignatureUrl || (s.schoolInfo && (s.schoolInfo.principalSignatureStorageUrl || s.schoolInfo.principalSignatureUrl)) || '';
  }

  function getPrincipalName() {
    var s = getSettings();
    return (s.principalName && String(s.principalName).trim()) ? String(s.principalName).trim() : '';
  }

  function getSchoolPhone() {
    var s = getSettings();
    return s.phone || (s.schoolInfo && s.schoolInfo.phone) || '';
  }

  function getSchoolAddress() {
    var s = getSettings();
    return s.address || (s.schoolInfo && s.schoolInfo.address) || '';
  }

  function getAcademicYear() {
    var s = getSettings();
    var store = getStore();
    return s.academicYear || (store.examConfig && store.examConfig.session) || '2026-2027';
  }

  function getAllStudents() {
    var store = getStore();
    return (store.students || []).filter(function(st) {
      if (!st) return false;
      var status = st.status ? String(st.status).trim().toLowerCase() : 'active';
      return status === 'active';
    });
  }

  function getAllStudentsForCert(certType) {
    var store = getStore();
    return (store.students || []).filter(function(st) {
      if (!st || st.inTrash || st.status === 'Deleted') return false;
      var status = (st.status || 'Active').toLowerCase();
      if (certType === 'tc') {
        return status === 'active' || status === 'left';
      }
      return status === 'active';
    });
  }

  function getStudentInitials(name) {
    if (!name) return 'ST';
    var parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase();
  }

  function formatDateWords(dateStr) {
    if (!dateStr) return '—';
    var d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    var day = d.getDate();
    var monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var month = monthNames[d.getMonth()];
    var year = d.getFullYear();

    var ones = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth',
      'Eleventh', 'Twelfth', 'Thirteenth', 'Fourteenth', 'Fifteenth', 'Sixteenth', 'Seventeenth', 'Eighteenth', 'Nineteenth', 'Twentieth',
      'Twenty-First', 'Twenty-Second', 'Twenty-Third', 'Twenty-Fourth', 'Twenty-Fifth', 'Twenty-Sixth', 'Twenty-Seventh', 'Twenty-Eighth', 'Twenty-Ninth', 'Thirtieth', 'Thirty-First'];
    
    var dayWords = ones[day] || (day + 'th');
    
    // Year to words helper
    function numberToWords(num) {
      var a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
        'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
      var b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      if (num === 2000) return 'Two Thousand';
      if (num > 2000 && num < 2100) {
        var rem = num - 2000;
        if (rem < 20) return 'Two Thousand ' + a[rem];
        var tens = Math.floor(rem / 10);
        var unit = rem % 10;
        return 'Two Thousand ' + b[tens] + (unit ? ' ' + a[unit] : '');
      }
      return String(num);
    }

    var dd = (day < 10 ? '0' : '') + day;
    var mm = ((d.getMonth() + 1) < 10 ? '0' : '') + (d.getMonth() + 1);
    var formattedNumeric = dd + '-' + mm + '-' + year;
    return formattedNumeric + ' (' + dayWords + ' ' + month + ' ' + numberToWords(year) + ')';
  }

  function formatDDMMYYYY(dateStr) {
    if (!dateStr) return '';
    var parts = String(dateStr).trim().split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return parts[2] + '-' + parts[1] + '-' + parts[0];
    }
    return dateStr;
  }

  // ==================== DOCUMENTS MODULE DEFINITION ====================
  var DocumentsModule = {

    init: function() {
      var container = document.getElementById('page-documents');
      if (!container) return;
      this.render();
    },

    render: function() {
      if (!requireAdmin()) return;

      var container = document.getElementById('page-documents');
      if (!container) return;

      var html = '';
      html += '<div class="docs-dashboard" style="max-width:1200px; margin:0 auto; padding:10px 15px 40px 15px;">';
      
      // Page Header
      html += '  <div class="docs-header" style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:16px; margin-bottom:24px; border-bottom:1px solid var(--border-color); padding-bottom:16px;">';
      html += '    <div>';
      html += '      <h2 style="font-size:22px; font-weight:700; margin:0 0 6px 0; display:flex; align-items:center; gap:10px;">';
      html += '        <span style="font-size:24px;">🪪</span> Document &amp; ID Generator';
      html += '      </h2>';
      html += '      <p style="font-size:13px; color:var(--text-secondary); margin:0;">';
      html += '        Generate professional Examination Admit Cards, Official School Certificates, and Student ID Cards.';
      html += '      </p>';
      html += '    </div>';
      html += '    <div style="font-size:12px; color:var(--text-secondary); background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:8px; padding:8px 12px; display:flex; align-items:center; gap:8px;">';
      html += '      <span class="material-icons-round" style="color:var(--accent-primary); font-size:16px;">verified</span>';
      html += '      <span>Digital Signatures: ' + (getPrincipalSignature() ? '<b style="color:var(--success);">Active</b>' : '<b style="color:var(--warning);">Not Uploaded</b> (Configure in Admin Settings)') + '</span>';
      html += '    </div>';
      html += '  </div>';

      if (!getPrincipalName()) {
        html += '  <div class="docs-hint-banner" style="margin-bottom:16px; padding:10px 14px; background:rgba(245, 158, 11, 0.1); border:1px solid rgba(245, 158, 11, 0.3); border-radius:8px; font-size:12.5px; color:var(--text-primary); display:flex; align-items:center; gap:8px;">';
        html += '    <span class="material-icons-round" style="color:var(--warning, #f59e0b); font-size:18px;">info</span>';
        html += '    <span>Add the principal\'s name in Admin Panel → School Settings</span>';
        html += '  </div>';
      }

      // SECTION A: Generate Document
      html += '  <section class="docs-section" style="margin-bottom:28px;">';
      html += '    <div style="display:flex; align-items:center; gap:8px; margin-bottom:14px;">';
      html += '      <span class="material-icons-round" style="color:var(--accent-primary); font-size:20px;">description</span>';
      html += '      <h3 style="font-size:16px; font-weight:600; margin:0;">Generate Document</h3>';
      html += '    </div>';
      html += '    <div class="docs-cards-grid" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(240px, 1fr)); gap:16px;">';

      // Card 1: Admit Card
      html += '      <div class="doc-card" id="card-admit-card" onclick="DocumentsModule.selectWorkflow(\'admit-card\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(99, 102, 241, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">📋</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">Admit Card</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">Exam Hall Ticket</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">2 per A4 portrait. Exam schedule table, candidate &amp; principal signature.</p>';
      html += '      </div>';

      // Card 2: Bonafide Certificate
      html += '      <div class="doc-card" id="card-bonafide" onclick="DocumentsModule.selectWorkflow(\'bonafide\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(16, 185, 129, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">📄</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">Bonafide Certificate</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">Student Verification</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">Official letterhead verification for bank, passport, or scholarship use.</p>';
      html += '      </div>';

      // Card 3: Transfer Certificate
      html += '      <div class="doc-card" id="card-tc" onclick="DocumentsModule.selectWorkflow(\'tc\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(245, 158, 11, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">🔄</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">Transfer Certificate</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">School Leaving TC</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">State board compliant 18-point formal TC with leaving reason &amp; conduct.</p>';
      html += '      </div>';

      // Card 4: Character Certificate
      html += '      <div class="doc-card" id="card-character" onclick="DocumentsModule.selectWorkflow(\'character\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(139, 92, 246, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">📜</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">Character Certificate</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">Conduct &amp; Moral Record</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">Official testament of commendable character, behavior, and tenure.</p>';
      html += '      </div>';

      html += '    </div>';
      html += '  </section>';

      // SECTION B: Generate ID Card
      html += '  <section class="docs-section" style="margin-bottom:28px;">';
      html += '    <div style="display:flex; align-items:center; gap:8px; margin-bottom:14px;">';
      html += '      <span class="material-icons-round" style="color:var(--accent-primary); font-size:20px;">badge</span>';
      html += '      <h3 style="font-size:16px; font-weight:600; margin:0;">Generate ID Card</h3>';
      html += '    </div>';
      html += '    <div class="docs-cards-grid" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(280px, 1fr)); gap:16px;">';

      // Card 5: Standard ID Card
      html += '      <div class="doc-card" id="card-id-standard" onclick="DocumentsModule.selectWorkflow(\'id-standard\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(59, 130, 246, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">🪪</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">Student ID Card (Standard)</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">4 per A4 Landscape</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">Horizontal credit-card proportions (85.6mm &times; 54mm) with photo &amp; emergency contact.</p>';
      html += '      </div>';

      // Card 6: ID Card With Parent Photo
      html += '      <div class="doc-card" id="card-id-parent" onclick="DocumentsModule.selectWorkflow(\'id-parent\')" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:12px; padding:18px; cursor:pointer; transition:all 0.2s ease; position:relative; overflow:hidden;">';
      html += '        <div style="display:flex; align-items:center; gap:12px; margin-bottom:10px;">';
      html += '          <div style="width:42px; height:42px; border-radius:10px; background:rgba(236, 72, 153, 0.12); display:flex; align-items:center; justify-content:center; font-size:22px;">👨‍👩‍👧</div>';
      html += '          <div>';
      html += '            <h4 style="margin:0; font-size:15px; font-weight:600;">ID Card (With Parent Photo)</h4>';
      html += '            <span style="font-size:11px; color:var(--text-secondary);">Gate Security / Pickup Auth</span>';
      html += '          </div>';
      html += '        </div>';
      html += '        <p style="font-size:12px; color:var(--text-secondary); margin:0; line-height:1.4;">Dual photo format featuring student and parent/guardian photo placeholders.</p>';
      html += '      </div>';

      html += '    </div>';
      html += '  </section>';

      // Workflow Panel Container
      html += '  <div id="docs-workflow-panel" class="hidden" style="background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:14px; padding:24px; margin-top:20px; box-shadow:0 4px 20px rgba(0,0,0,0.06);"></div>';

      html += '</div>';

      container.innerHTML = html;

      // Restore active workflow if previously open
      if (currentWorkflow) {
        this.selectWorkflow(currentWorkflow);
      }
    },

    selectWorkflow: function(workflowKey) {
      if (!requireAdmin()) return;

      currentWorkflow = workflowKey;

      // Update card visual styles
      document.querySelectorAll('.doc-card').forEach(function(c) {
        c.style.borderColor = 'var(--border-color)';
        c.style.background = 'var(--bg-secondary)';
      });

      var activeCard = document.getElementById('card-' + workflowKey);
      if (activeCard) {
        activeCard.style.borderColor = 'var(--accent-primary)';
        activeCard.style.background = 'rgba(99, 102, 241, 0.05)';
      }

      var panel = document.getElementById('docs-workflow-panel');
      if (!panel) return;
      panel.classList.remove('hidden');

      if (workflowKey === 'admit-card') {
        this.showAdmitCardFlow();
      } else if (workflowKey === 'bonafide') {
        this.showCertificateFlow('bonafide');
      } else if (workflowKey === 'tc') {
        this.showCertificateFlow('tc');
      } else if (workflowKey === 'character') {
        this.showCertificateFlow('character');
      } else if (workflowKey === 'id-standard') {
        this.showIDCardFlow(false);
      } else if (workflowKey === 'id-parent') {
        this.showIDCardFlow(true);
      }

      // Smooth scroll to workflow panel
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },

    // =========================================================================
    // PHASE 3 — ADMIT CARD GENERATOR FLOW
    // =========================================================================
    showAdmitCardFlow: function() {
      var store = getStore();
      var panel = document.getElementById('docs-workflow-panel');
      if (!panel) return;

      var examTerms = store.examTerms || {};
      var termKeys = Object.keys(examTerms);

      console.log('[DocumentsModule] showAdmitCardFlow invoked. examTerms count:', termKeys.length, examTerms);

      // Graceful Empty State when no exam terms are configured
      if (termKeys.length === 0) {
        console.log('[DocumentsModule] No exams configured. Rendering empty state.');
        var emptyHtml = '';
        emptyHtml += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; border-bottom:1px solid var(--border-color); padding-bottom:12px;">';
        emptyHtml += '  <h3 style="margin:0; font-size:18px; font-weight:700; display:flex; align-items:center; gap:8px;">';
        emptyHtml += '    <span>📋</span> Examination Admit Card Generator';
        emptyHtml += '  </h3>';
        emptyHtml += '  <button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'docs-workflow-panel\').classList.add(\'hidden\');">Close</button>';
        emptyHtml += '</div>';
        emptyHtml += '<div style="text-align:center; padding:45px 20px; background:var(--bg-primary); border:1px dashed var(--border-color); border-radius:12px;">';
        emptyHtml += '  <div style="font-size:42px; margin-bottom:12px;">📅</div>';
        emptyHtml += '  <h4 style="font-size:16px; font-weight:700; margin:0 0 8px 0; color:var(--text-primary);">No Exams Configured</h4>';
        emptyHtml += '  <p style="font-size:13px; color:var(--text-secondary); max-width:480px; margin:0 auto 20px auto; line-height:1.5;">';
        emptyHtml += '    No exams configured. Please set up exam schedule in Settings first.';
        emptyHtml += '  </p>';
        emptyHtml += '  <button type="button" class="btn btn-primary" onclick="SchoolApp.navigate(\'exams\')">';
        emptyHtml += '    <span class="material-icons-round" style="font-size:16px; vertical-align:middle;">assignment</span> Go to Exams Setup';
        emptyHtml += '  </button>';
        emptyHtml += '</div>';
        panel.innerHTML = emptyHtml;
        return;
      }

      var studentClasses = Array.from(new Set((store.students || []).map(function(s) { return String(s.class || '').trim(); }).filter(Boolean))).sort(function(a,b) {
        var numA = parseInt(a, 10), numB = parseInt(b, 10);
        return (!isNaN(numA) && !isNaN(numB)) ? numA - numB : a.localeCompare(b);
      });
      var classes = (store.settings && Array.isArray(store.settings.classes) && store.settings.classes.length > 0)
        ? store.settings.classes
        : (studentClasses.length > 0 ? studentClasses : ['1', '2', '3', '4', '5']);

      var studentSections = Array.from(new Set((store.students || []).map(function(s) { return String(s.section || '').trim(); }).filter(Boolean))).sort();
      var sections = (store.settings && Array.isArray(store.settings.sections) && store.settings.sections.length > 0)
        ? store.settings.sections
        : (studentSections.length > 0 ? studentSections : ['A', 'B', 'C']);

      var html = '';
      html += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; border-bottom:1px solid var(--border-color); padding-bottom:12px;">';
      html += '  <h3 style="margin:0; font-size:18px; font-weight:700; display:flex; align-items:center; gap:8px;">';
      html += '    <span>📋</span> Examination Admit Card Generator';
      html += '  </h3>';
      html += '  <button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'docs-workflow-panel\').classList.add(\'hidden\');">Close</button>';
      html += '</div>';

      // Step 1: Selection Form
      html += '<div style="background:var(--bg-primary); border:1px solid var(--border-color); border-radius:10px; padding:18px; margin-bottom:20px;">';
      html += '  <div style="font-size:13px; font-weight:600; color:var(--text-primary); margin-bottom:12px;">Step 1: Select Exam &amp; Target Class</div>';
      html += '  <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:14px;">';
      
      // Exam Dropdown
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">Examination</label>';
      html += '      <select id="ac-exam-select" class="form-select" onchange="DocumentsModule.onAdmitCardFilterChange()">';
      termKeys.forEach(function(k) {
        var t = examTerms[k];
        html += '        <option value="' + escapeHTML(k) + '">' + escapeHTML(t.name || k) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      // Class Dropdown
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">Class</label>';
      html += '      <select id="ac-class-select" class="form-select" onchange="DocumentsModule.onAdmitCardFilterChange()">';
      html += '        <option value="ALL">All Classes</option>';
      classes.forEach(function(c) {
        html += '        <option value="' + escapeHTML(c) + '">Class ' + escapeHTML(c) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      // Section Dropdown
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">Section</label>';
      html += '      <select id="ac-section-select" class="form-select" onchange="DocumentsModule.onAdmitCardFilterChange()">';
      html += '        <option value="ALL">All Sections</option>';
      sections.forEach(function(s) {
        html += '        <option value="' + escapeHTML(s) + '">Section ' + escapeHTML(s) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      html += '  </div>';
      html += '</div>';

      // Step 2: Subject Timetable Container
      html += '<div id="ac-timetable-container" style="background:var(--bg-primary); border:1px solid var(--border-color); border-radius:10px; padding:18px; margin-bottom:20px;"></div>';

      // Step 3: Actions & Preview Container
      html += '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:20px;">';
      html += '  <div id="ac-student-count-badge" style="font-size:13px; font-weight:600; color:var(--text-secondary);">Loading students...</div>';
      html += '  <div style="display:flex; gap:10px;">';
      html += '    <button class="btn btn-secondary" onclick="DocumentsModule.renderAdmitCardsPreview()">';
      html += '      <span class="material-icons-round" style="font-size:16px; vertical-align:middle;">visibility</span> Preview Admit Cards';
      html += '    </button>';
      html += '    <button class="btn btn-primary" onclick="DocumentsModule.printAdmitCards()">';
      html += '      <span class="material-icons-round" style="font-size:16px; vertical-align:middle;">print</span> Print All Admit Cards';
      html += '    </button>';
      html += '  </div>';
      html += '</div>';

      html += '<div id="ac-preview-container" style="border:1px dashed var(--border-color); border-radius:10px; padding:16px; background:var(--bg-secondary); max-height:700px; overflow-y:auto;"></div>';

      panel.innerHTML = html;

      this.onAdmitCardFilterChange();
    },

    onAdmitCardFilterChange: function() {
      var store = getStore();
      var examSelect = document.getElementById('ac-exam-select');
      var classSelect = document.getElementById('ac-class-select');
      var secSelect = document.getElementById('ac-section-select');
      if (!examSelect || !classSelect || !secSelect) return;

      var termId = examSelect.value;
      var className = classSelect.value;
      var section = secSelect.value;

      console.log('[DocumentsModule] onAdmitCardFilterChange:', { termId: termId, className: className, section: section });

      // Resolve subjects: list only the selected class's exam subjects for that term (normalized match, never every school subject)
      var subjects = [];
      if (className !== 'ALL' && store.examSubjects && store.examSubjects[termId]) {
        var termSubMap = store.examSubjects[termId];
        if (termSubMap[className] && Array.isArray(termSubMap[className].subjects)) {
          subjects = termSubMap[className].subjects;
        } else {
          var normClassKey = function(cls) {
            return String(cls || '').replace(/^class\s+/i, '').trim().toLowerCase();
          };
          var targetNorm = normClassKey(className);
          var matchedKey = Object.keys(termSubMap).find(function(k) {
            return normClassKey(k) === targetNorm;
          });
          if (!matchedKey) {
            var baseNorm = targetNorm.replace(/[-_\s][a-z0-9]$/i, '').trim();
            matchedKey = Object.keys(termSubMap).find(function(k) {
              return normClassKey(k).replace(/[-_\s][a-z0-9]$/i, '').trim() === baseNorm;
            });
          }
          if (matchedKey && termSubMap[matchedKey] && Array.isArray(termSubMap[matchedKey].subjects)) {
            subjects = termSubMap[matchedKey].subjects;
          }
        }
      }

      // Default dates must fall inside the term dates and skip Sundays
      var examTerm = (store.examTerms && store.examTerms[termId]) || {};
      var curDate = examTerm.startDate ? new Date(examTerm.startDate) : new Date();
      if (isNaN(curDate.getTime())) curDate = new Date();
      var endDate = examTerm.endDate ? new Date(examTerm.endDate) : null;
      if (endDate && isNaN(endDate.getTime())) endDate = null;

      timetableRows = subjects.map(function(sub) {
        // Skip Sundays only (0)
        while (curDate.getDay() === 0) {
          curDate.setDate(curDate.getDate() + 1);
        }
        // Keep within term endDate if defined
        if (endDate && curDate > endDate) {
          curDate = new Date(endDate);
          while (curDate.getDay() === 0) {
            curDate.setDate(curDate.getDate() - 1);
          }
        }
        var yyyy = curDate.getFullYear();
        var mm = String(curDate.getMonth() + 1).padStart(2, '0');
        var dd = String(curDate.getDate()).padStart(2, '0');
        var dateVal = yyyy + '-' + mm + '-' + dd;

        // Move to next day for subsequent subject
        curDate.setDate(curDate.getDate() + 1);

        return {
          subject: sub.name || 'Subject',
          date: dateVal,
          time: '09:00 AM – 12:00 PM',
          marks: sub.fullMarks || 100
        };
      });

      this.renderAdmitCardTimetableForm();
      this.updateAdmitCardStudentCount();
      this.renderAdmitCardsPreview();
    },

    renderAdmitCardTimetableForm: function() {
      var container = document.getElementById('ac-timetable-container');
      if (!container) return;

      var html = '';
      html += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">';
      html += '  <div style="font-size:13px; font-weight:600; color:var(--text-primary);">Step 2: Examination Schedule (Editable before print)</div>';
      html += '  <button type="button" class="btn btn-secondary btn-xs" onclick="DocumentsModule.addTimetableRow()">+ Add Subject</button>';
      html += '</div>';

      html += '<div style="overflow-x:auto;">';
      html += '  <table style="width:100%; border-collapse:collapse; font-size:12px;">';
      html += '    <thead>';
      html += '      <tr style="background:var(--bg-secondary); border-bottom:1px solid var(--border-color); text-align:left;">';
      html += '        <th style="padding:8px 10px;">Subject</th>';
      html += '        <th style="padding:8px 10px;">Date</th>';
      html += '        <th style="padding:8px 10px;">Time</th>';
      html += '        <th style="padding:8px 10px; width:90px;">Max Marks</th>';
      html += '        <th style="padding:8px 10px; width:40px;"></th>';
      html += '      </tr>';
      html += '    </thead>';
      html += '    <tbody>';

      timetableRows.forEach(function(row, idx) {
        html += '      <tr style="border-bottom:1px solid var(--border-color);">';
        html += '        <td style="padding:6px 10px;"><input type="text" class="form-input" style="padding:4px 8px; font-size:12px;" value="' + escapeHTML(row.subject) + '" onchange="DocumentsModule.updateTimetableRow(' + idx + ', \'subject\', this.value)"></td>';
        html += '        <td style="padding:6px 10px;"><input type="date" class="form-input" style="padding:4px 8px; font-size:12px;" value="' + escapeHTML(row.date) + '" onchange="DocumentsModule.updateTimetableRow(' + idx + ', \'date\', this.value)"></td>';
        html += '        <td style="padding:6px 10px;"><input type="text" class="form-input" style="padding:4px 8px; font-size:12px;" value="' + escapeHTML(row.time) + '" onchange="DocumentsModule.updateTimetableRow(' + idx + ', \'time\', this.value)"></td>';
        html += '        <td style="padding:6px 10px;"><input type="number" class="form-input" style="padding:4px 8px; font-size:12px;" value="' + escapeHTML(row.marks) + '" onchange="DocumentsModule.updateTimetableRow(' + idx + ', \'marks\', this.value)"></td>';
        html += '        <td style="padding:6px 10px; text-align:center;"><button type="button" class="btn btn-danger btn-xs" style="padding:2px 6px;" onclick="DocumentsModule.removeTimetableRow(' + idx + ')">&times;</button></td>';
        html += '      </tr>';
      });

      html += '    </tbody>';
      html += '  </table>';
      html += '</div>';

      container.innerHTML = html;
    },

    updateTimetableRow: function(idx, field, val) {
      if (timetableRows[idx]) {
        timetableRows[idx][field] = val;
      }
    },

    addTimetableRow: function() {
      timetableRows.push({
        subject: 'New Subject',
        date: (typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA'),
        time: '09:00 AM – 12:00 PM',
        marks: 100
      });
      this.renderAdmitCardTimetableForm();
    },

    removeTimetableRow: function(idx) {
      timetableRows.splice(idx, 1);
      this.renderAdmitCardTimetableForm();
    },

    getFilteredAdmitCardStudents: function() {
      var classSelect = document.getElementById('ac-class-select');
      var secSelect = document.getElementById('ac-section-select');
      var selectedClass = classSelect ? classSelect.value : 'ALL';
      var selectedSec = secSelect ? secSelect.value : 'ALL';

      var allStudents = getAllStudents();
      return allStudents.filter(function(st) {
        var matchClass = (selectedClass === 'ALL' || String(st.class).trim().toLowerCase() === String(selectedClass).trim().toLowerCase());
        var matchSec = (selectedSec === 'ALL' || String(st.section).trim().toLowerCase() === String(selectedSec).trim().toLowerCase());
        return matchClass && matchSec;
      });
    },

    updateAdmitCardStudentCount: function() {
      var badge = document.getElementById('ac-student-count-badge');
      if (!badge) return;
      var matching = this.getFilteredAdmitCardStudents();
      badge.innerHTML = '<span class="material-icons-round" style="font-size:16px; vertical-align:middle; color:var(--accent-primary);">groups</span> <b>' + matching.length + '</b> student(s) selected for printing';
    },

    buildAdmitCardHTML: function(student, examName, isPrint) {
      var schoolName = getSchoolName();
      var logo = getSchoolLogo();
      var signature = getPrincipalSignature();
      var principalName = getPrincipalName();
      var year = getAcademicYear();
      var sName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'Student Name';
      var initials = getStudentInitials(sName);
      var roll = student.rollNumber || '—';
      var adm = student.admissionNumber || '—';
      var sClass = student.class || '—';
      var sSec = student.section || '—';
      var settings = getSettings();
      var contactLine = (settings.address || '') + (settings.phone ? ' · Ph: ' + settings.phone : '');

      var card = '';
      card += '<div class="admit-card" style="border:1.5px solid #1E293B; border-radius:8px; padding:12px 14px; background:#FFF; color:#0F172A; font-family:-apple-system, BlinkMacSystemFont, Roboto, sans-serif; position:relative; page-break-inside:avoid; break-inside:avoid; box-sizing:border-box; margin-bottom:12mm;">';
      
      // Header
      card += '  <div style="display:flex; align-items:center; gap:12px; border-bottom:1.5px solid #1E293B; padding-bottom:8px; margin-bottom:8px;">';
      if (logo) {
        card += '    <img src="' + logo + '" style="width:40px; height:40px; object-fit:contain;" />';
      }
      card += '    <div style="flex:1; text-align:center;">';
      card += '      <div style="font-size:15px; font-weight:800; text-transform:uppercase; letter-spacing:0.5px; line-height:1.2;">' + escapeHTML(schoolName) + '</div>';
      if (contactLine) {
        card += '      <div style="font-size:9.5px; color:#475569; margin-top:2px;">' + escapeHTML(contactLine) + '</div>';
      }
      card += '    </div>';
      card += '  </div>';

      // Title Subheader
      card += '  <div style="display:flex; justify-content:space-between; align-items:center; background:#F1F5F9; border:1px solid #CBD5E1; border-radius:4px; padding:4px 8px; margin-bottom:10px; font-size:11px;">';
      card += '    <span style="font-weight:700; text-transform:uppercase; color:#0F172A;">ADMIT CARD — ' + escapeHTML(examName) + '</span>';
      card += '    <span style="color:#475569; font-weight:600;">Academic Year: ' + escapeHTML(year) + '</span>';
      card += '  </div>';

      // Student Details with Photo Placeholder
      card += '  <div style="display:flex; gap:12px; align-items:center; margin-bottom:10px; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:6px; padding:8px 10px;">';
      
      // Photo box
      if (student.photoUrl) {
        card += '    <img src="' + student.photoUrl + '" style="width:50px; height:60px; object-fit:cover; border-radius:4px; border:1px solid #CBD5E1;" />';
      } else {
        card += '    <div class="photo-placeholder" style="width:50px; height:60px; border:1px dashed #94A3B8; background:#FFFFFF; display:flex; flex-direction:column; align-items:center; justify-content:center; border-radius:4px; text-align:center; flex-shrink:0;">';
        card += '      <span class="initials" style="font-size:16px; font-weight:700; color:#334155; line-height:1;">' + escapeHTML(initials) + '</span>';
        card += '      <span class="label" style="font-size:8px; color:#64748B; margin-top:4px; line-height:1; font-weight:500;">Affix Photo</span>';
        card += '    </div>';
      }

      // Fields
      card += '    <div style="flex:1; display:grid; grid-template-columns:1fr 1fr; gap:4px 12px; font-size:11.5px;">';
      card += '      <div><span style="color:#64748B; font-weight:500;">Name:</span> <b style="color:#0F172A;">' + escapeHTML(sName) + '</b></div>';
      card += '      <div><span style="color:#64748B; font-weight:500;">Roll No:</span> <b style="color:#0F172A;">' + escapeHTML(roll) + '</b></div>';
      card += '      <div><span style="color:#64748B; font-weight:500;">Class:</span> <b style="color:#0F172A;">' + escapeHTML(sClass) + '</b> &nbsp; <span style="color:#64748B; font-weight:500;">Sec:</span> <b style="color:#0F172A;">' + escapeHTML(sSec) + '</b></div>';
      card += '      <div><span style="color:#64748B; font-weight:500;">Adm No:</span> <b style="color:#0F172A;">' + escapeHTML(adm) + '</b></div>';
      card += '    </div>';
      card += '  </div>';

      // Timetable Table
      card += '  <div style="margin-bottom:12px;">';
      card += '    <div style="font-size:10px; font-weight:700; text-transform:uppercase; color:#475569; margin-bottom:4px; letter-spacing:0.3px;">EXAMINATION SCHEDULE</div>';
      card += '    <table style="width:100%; border-collapse:collapse; font-size:10.5px; border:1px solid #CBD5E1;">';
      card += '      <thead>';
      card += '        <tr style="background:#F1F5F9; border-bottom:1px solid #CBD5E1; text-align:left;">';
      card += '          <th style="padding:4px 8px; border-right:1px solid #CBD5E1;">Subject</th>';
      card += '          <th style="padding:4px 8px; border-right:1px solid #CBD5E1;">Date</th>';
      card += '          <th style="padding:4px 8px; border-right:1px solid #CBD5E1;">Time</th>';
      card += '          <th style="padding:4px 8px; text-align:center;">Marks</th>';
      card += '        </tr>';
      card += '      </thead>';
      card += '      <tbody>';

      timetableRows.forEach(function(row, rIdx) {
        var bg = rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        card += '        <tr style="background:' + bg + '; border-bottom:1px solid #E2E8F0;">';
        card += '          <td style="padding:3.5px 8px; border-right:1px solid #E2E8F0; font-weight:600;">' + escapeHTML(row.subject) + '</td>';
        card += '          <td style="padding:3.5px 8px; border-right:1px solid #E2E8F0;">' + escapeHTML(formatDDMMYYYY(row.date)) + '</td>';
        card += '          <td style="padding:3.5px 8px; border-right:1px solid #E2E8F0;">' + escapeHTML(row.time) + '</td>';
        card += '          <td style="padding:3.5px 8px; text-align:center;">' + escapeHTML(row.marks) + '</td>';
        card += '        </tr>';
      });

      card += '      </tbody>';
      card += '    </table>';
      card += '  </div>';

      // Signatures
      card += '  <div style="display:flex; justify-content:space-between; align-items:flex-end; padding-top:10px; border-top:1px dashed #CBD5E1; font-size:11px;">';
      card += '    <div>';
      card += '      <div style="height:28px;"></div>';
      card += '      <div style="border-top:1px solid #475569; padding-top:2px; font-weight:600; width:130px;">Candidate Signature</div>';
      card += '    </div>';
      card += '    <div style="text-align:right;">';
      if (signature) {
        card += '      <img src="' + signature + '" style="max-height:35px; max-width:130px; object-fit:contain; display:block; margin-left:auto; margin-bottom:2px;" />';
      } else {
        card += '      <div style="height:28px;"></div>';
      }
      card += '      <div style="border-top:1px solid #475569; padding-top:2px; font-weight:600; min-width:130px;">';
      if (principalName) {
        card += '        ' + escapeHTML(principalName) + '<br><span style="font-size:9.5px; color:#64748B; font-weight:400;">Principal</span>';
      } else {
        card += '        <span style="font-size:10px; color:#1E293B; font-weight:600;">Principal</span>';
      }
      card += '      </div>';
      card += '    </div>';
      card += '  </div>';

      card += '</div>';

      return card;
    },

    renderAdmitCardsPreview: function() {
      var preview = document.getElementById('ac-preview-container');
      if (!preview) return;

      var students = this.getFilteredAdmitCardStudents();
      if (students.length === 0) {
        preview.innerHTML = '<div style="text-align:center; padding:30px; color:var(--text-secondary);">No active students found matching the selected class/section.</div>';
        return;
      }

      var examSelect = document.getElementById('ac-exam-select');
      var examName = (examSelect && examSelect.options[examSelect.selectedIndex]) ? examSelect.options[examSelect.selectedIndex].text : 'Term Examination';

      var html = '<div style="display:flex; flex-direction:column; gap:16px;">';
      students.slice(0, 4).forEach(function(st) {
        html += DocumentsModule.buildAdmitCardHTML(st, examName, false);
      });
      if (students.length > 4) {
        html += '<div style="text-align:center; font-size:12px; color:var(--text-secondary); padding:10px; background:var(--bg-primary); border-radius:6px;">';
        html += 'Showing first 4 of ' + students.length + ' admit cards in preview. Click <b>Print All Admit Cards</b> to generate the complete print batch.';
        html += '</div>';
      }
      html += '</div>';

      preview.innerHTML = html;
    },

    printAdmitCards: function() {
      var students = this.getFilteredAdmitCardStudents();
      if (students.length === 0) {
        SchoolApp.showToast('No students to print.', 'warning');
        return;
      }

      var examSelect = document.getElementById('ac-exam-select');
      var examName = (examSelect && examSelect.options[examSelect.selectedIndex]) ? examSelect.options[examSelect.selectedIndex].text : 'Term Examination';

      // 2 per A4 portrait page
      var pagesHTML = '';
      for (var i = 0; i < students.length; i += 2) {
        var pageCards = '';
        pageCards += this.buildAdmitCardHTML(students[i], examName, true);
        if (students[i + 1]) {
          pageCards += this.buildAdmitCardHTML(students[i + 1], examName, true);
        }
        var pageBreak = (i + 2 < students.length) ? 'page-break' : '';
        pagesHTML += '<div class="' + pageBreak + '" style="min-height:280mm; box-sizing:border-box;">' + pageCards + '</div>';
      }

      this.printDocument(pagesHTML, 'portrait', '8mm');
    },

    // =========================================================================
    // PHASE 4 — CERTIFICATE GENERATOR FLOW
    // =========================================================================
    showCertificateFlow: function(certType) {
      var panel = document.getElementById('docs-workflow-panel');
      if (!panel) return;

      var titles = {
        bonafide: 'Bonafide Certificate Generator',
        tc: 'Transfer Certificate (TC) Generator',
        character: 'Character Certificate Generator'
      };

      var html = '';
      html += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; border-bottom:1px solid var(--border-color); padding-bottom:12px;">';
      html += '  <h3 style="margin:0; font-size:18px; font-weight:700; display:flex; align-items:center; gap:8px;">';
      html += '    <span>📜</span> ' + escapeHTML(titles[certType] || 'Certificate Generator');
      html += '  </h3>';
      html += '  <button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'docs-workflow-panel\').classList.add(\'hidden\');">Close</button>';
      html += '</div>';

      // Shared Student Search Component
      html += '<div style="background:var(--bg-primary); border:1px solid var(--border-color); border-radius:10px; padding:18px; margin-bottom:20px;">';
      html += '  <label class="form-label" style="font-size:13px; font-weight:600;">Search &amp; Select Student</label>';
      html += '  <div style="position:relative;">';
      html += '    <input type="text" id="cert-student-search" class="form-input" placeholder="Search student by name, roll number, or admission number..." oninput="DocumentsModule.searchStudents(this.value, \'' + certType + '\')" autocomplete="off">';
      html += '    <div id="cert-student-results" style="margin-top:8px; max-height:200px; overflow-y:auto; display:none; background:var(--bg-secondary); border:1px solid var(--border-color); border-radius:8px;"></div>';
      html += '  </div>';
      html += '  <div id="cert-selected-student-banner" style="margin-top:12px; display:none; padding:10px 14px; background:rgba(99, 102, 241, 0.08); border:1px solid rgba(99, 102, 241, 0.2); border-radius:8px; font-size:13px;"></div>';
      html += '</div>';

      // Certificate Editor & Live Preview Container
      html += '<div id="cert-editor-container" class="hidden">';
      html += '  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">';
      html += '    <div style="font-size:13px; font-weight:600; color:var(--text-primary);">Certificate Preview &amp; Configuration</div>';
      html += '    <button class="btn btn-primary" onclick="DocumentsModule.printCurrentCertificate(\'' + certType + '\')">';
      html += '      <span class="material-icons-round" style="font-size:16px; vertical-align:middle;">print</span> Print Certificate';
      html += '    </button>';
      html += '  </div>';
      html += '  <div id="cert-preview-card" style="background:#FFF; color:#111827; border:1px solid var(--border-color); border-radius:10px; padding:30px; box-shadow:0 4px 20px rgba(0,0,0,0.06); max-width:800px; margin:0 auto; overflow-x:auto;"></div>';
      html += '</div>';

      panel.innerHTML = html;

      // Reset student selection
      selectedStudent = null;
    },

    searchStudents: function(query, certType) {
      var resultsContainer = document.getElementById('cert-student-results');
      if (!resultsContainer) return;

      var q = (query || '').trim().toLowerCase();
      if (!q) {
        resultsContainer.innerHTML = '';
        resultsContainer.style.display = 'none';
        return;
      }

      var allStudents = getAllStudentsForCert(certType);
      var matches = allStudents.filter(function(st) {
        var sName = ((st.name || '') + ' ' + (st.firstName || '') + ' ' + (st.lastName || '')).toLowerCase();
        var roll = String(st.rollNumber || '').toLowerCase();
        var adm = String(st.admissionNumber || '').toLowerCase();
        return sName.indexOf(q) !== -1 || roll.indexOf(q) !== -1 || adm.indexOf(q) !== -1;
      });

      if (matches.length === 0) {
        resultsContainer.innerHTML = '<div style="padding:10px 14px; color:var(--text-secondary); font-size:12px;">No matching students found.</div>';
        resultsContainer.style.display = 'block';
        return;
      }

      var html = '';
      matches.slice(0, 10).forEach(function(st) {
        var name = st.name || ((st.firstName || '') + ' ' + (st.lastName || '')).trim();
        var details = 'Class ' + (st.class || '—') + '-' + (st.section || '—') + ' | Roll: ' + (st.rollNumber || '—') + ' | Adm: ' + (st.admissionNumber || '—');
        html += '<div style="padding:8px 12px; cursor:pointer; border-bottom:1px solid var(--border-color); display:flex; justify-content:space-between; align-items:center;" onmouseover="this.style.background=\'var(--bg-primary)\'" onmouseout="this.style.background=\'\'" onclick="DocumentsModule.selectStudentForCert(\'' + st.id + '\', \'' + certType + '\')">';
        html += '  <div>';
        html += '    <div style="font-weight:600; font-size:13px; color:var(--text-primary);">' + escapeHTML(name) + '</div>';
        html += '    <div style="font-size:11px; color:var(--text-secondary);">' + escapeHTML(details) + '</div>';
        html += '  </div>';
        html += '  <button class="btn btn-secondary btn-xs">Select</button>';
        html += '</div>';
      });

      resultsContainer.innerHTML = html;
      resultsContainer.style.display = 'block';
    },

    selectStudentForCert: function(studentId, certType) {
      var allStudents = getAllStudentsForCert(certType);
      selectedStudent = allStudents.find(function(s) { return s.id === studentId; });
      if (!selectedStudent) return;

      var resultsContainer = document.getElementById('cert-student-results');
      if (resultsContainer) resultsContainer.style.display = 'none';

      var searchInput = document.getElementById('cert-student-search');
      if (searchInput) searchInput.value = '';

      var banner = document.getElementById('cert-selected-student-banner');
      if (banner) {
        var sName = selectedStudent.name || ((selectedStudent.firstName || '') + ' ' + (selectedStudent.lastName || '')).trim();
        var statusLabel = selectedStudent.status === 'Left' ? ' <span class="badge badge-secondary" style="font-size:11px;">Left (TC Issued)</span>' : ' <span class="badge badge-success" style="font-size:11px;">Active</span>';
        var bannerHTML = '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">';
        bannerHTML += '<div><span class="material-icons-round" style="color:var(--success); font-size:16px; vertical-align:middle;">check_circle</span> Selected Student: <b>' + escapeHTML(sName) + '</b>' + statusLabel + ' (Class ' + escapeHTML(selectedStudent.class || '—') + '-' + escapeHTML(selectedStudent.section || '—') + ', Adm No: ' + escapeHTML(selectedStudent.admissionNumber || '—') + ')</div>';
        bannerHTML += '</div>';

        if (certType === 'tc') {
          var pendingDue = 0;
          if (window.SchoolApp && typeof window.SchoolApp.getStudentFeeStats === 'function') {
            var feeStats = window.SchoolApp.getStudentFeeStats(selectedStudent.id);
            if (feeStats && feeStats.outstanding > 0) pendingDue = feeStats.outstanding;
          }

          if (pendingDue > 0) {
            bannerHTML += '<div style="margin-top:8px; padding:8px 12px; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:6px; color:var(--danger); font-size:12px; display:flex; align-items:center; gap:8px;">';
            bannerHTML += '<span class="material-icons-round" style="font-size:18px;">warning</span>';
            bannerHTML += '<span><b>Pending Dues Warning:</b> Student has <b>₹' + pendingDue.toLocaleString('en-IN') + '</b> in outstanding dues. (Dues remain collectable).</span>';
            bannerHTML += '</div>';
          }

          if (selectedStudent.status === 'Left') {
            bannerHTML += '<div style="margin-top:8px; font-size:12px; color:var(--text-secondary); display:flex; align-items:center; gap:6px;">';
            bannerHTML += '<span class="material-icons-round" style="font-size:16px; color:var(--accent-secondary);">info</span> Student is already marked as Left (TC Issued: <b>' + escapeHTML(selectedStudent.tcNumber || '—') + '</b>). Reprinting will retain this TC number.';
            bannerHTML += '</div>';
          } else {
            bannerHTML += '<div style="margin-top:10px; padding-top:8px; border-top:1px solid rgba(99,102,241,0.2);">';
            bannerHTML += '<label style="display:flex; align-items:center; gap:8px; font-weight:600; cursor:pointer; font-size:13px; color:var(--text-primary);">';
            bannerHTML += '<input type="checkbox" id="cert-tc-mark-left" checked style="width:16px; height:16px; accent-color:var(--accent-primary); cursor:pointer;"> Mark student as Left (TC Issued)?';
            bannerHTML += '</label>';
            bannerHTML += '<div style="font-size:11px; color:var(--text-secondary); margin-left:24px; margin-top:2px;">When checked, printing will confirm marking the student as Left. Excludes them from future auto-charges, exams, and attendance.</div>';
            bannerHTML += '</div>';
          }
        }

        banner.style.display = 'block';
        banner.innerHTML = bannerHTML;
      }

      var editorContainer = document.getElementById('cert-editor-container');
      if (editorContainer) editorContainer.classList.remove('hidden');

      this.renderCertificatePreview(certType);
    },

    renderCertificatePreview: function(certType) {
      var previewCard = document.getElementById('cert-preview-card');
      if (!previewCard || !selectedStudent) return;

      if (certType === 'bonafide') {
        previewCard.innerHTML = this.buildBonafideHTML(selectedStudent, false);
      } else if (certType === 'character') {
        previewCard.innerHTML = this.buildCharacterHTML(selectedStudent, false);
      } else if (certType === 'tc') {
        previewCard.innerHTML = this.buildTCHTML(selectedStudent, false);
      }
    },

    // 4A — BONAFIDE CERTIFICATE TEMPLATE
    buildBonafideHTML: function(student, isPrint) {
      var schoolName = getSchoolName();
      var logo = getSchoolLogo();
      var signature = getPrincipalSignature();
      var principalName = getPrincipalName();
      var year = getAcademicYear();
      var sName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'Student Name';
      var adm = student.admissionNumber || student.rollNumber || '001';
      var pName = student.parentName || 'Father';
      var mName = student.motherName || 'Mother';
      var sClass = student.class || '—';
      var sSec = student.section || '—';
      var gender = (student.gender || '').toLowerCase();
      var sonDaughter = (gender === 'female' || gender === 'girl') ? 'Daughter' : (gender === 'male' || gender === 'boy') ? 'Son' : 'Ward';
      var heShe = (gender === 'female' || gender === 'girl') ? 'She' : 'He';
      var settings = getSettings();
      var address = settings.address || '';
      var phone = settings.phone || '';
      var email = settings.email || '';
      var today = (typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA');

      var dateVal = today;
      var dateInput = document.getElementById('cert-bonafide-date');
      if (dateInput && dateInput.value) dateVal = dateInput.value;

      var fy = (typeof SchoolApp !== 'undefined' && SchoolApp.getFinancialYear) ? SchoolApp.getFinancialYear(dateVal) : (year.indexOf('-') !== -1 ? year : (year + '-' + String(parseInt(year, 10) + 1).slice(-2)));
      var certNo = student.bonafideCertNo;
      if (!certNo) {
        var nextSeq = 1;
        var store = getStore();
        if (store && Array.isArray(store.students)) {
          store.students.forEach(function(st) {
            if (st.bonafideCertNo && st.bonafideCertNo.startsWith('BON/' + fy + '/')) {
              var p = st.bonafideCertNo.split('/');
              var num = parseInt(p[2], 10);
              if (!isNaN(num) && num >= nextSeq) nextSeq = num + 1;
            }
          });
        }
        certNo = 'BON/' + fy + '/' + String(nextSeq).padStart(6, '0');
      }

      var purpose = 'General Purpose';
      var purposeInput = document.getElementById('cert-bonafide-purpose');
      if (purposeInput) purpose = purposeInput.value;

      var affiliation = settings.affiliation || settings.affiliationNo || (settings.schoolInfo && (settings.schoolInfo.affiliation || settings.schoolInfo.affiliationNo)) || '';
      var udise = settings.udiseCode || settings.udiseNo || (settings.schoolInfo && (settings.schoolInfo.udiseCode || settings.schoolInfo.udiseNo)) || '';

      var html = '';
      html += '<div class="certificate bonafide-cert" style="font-family:Georgia, serif; color:#1E293B; line-height:1.7; position:relative; box-sizing:border-box;">';

      // Letterhead
      html += '  <div style="text-align:center; border-bottom:2px solid #0F172A; padding-bottom:14px; margin-bottom:20px;">';
      if (logo) {
        html += '    <img src="' + logo + '" style="max-height:60px; max-width:180px; object-fit:contain; margin-bottom:8px;" />';
      }
      html += '    <h1 style="margin:0 0 4px 0; font-size:24px; font-weight:800; text-transform:uppercase; letter-spacing:1px; color:#0F172A;">' + escapeHTML(schoolName) + '</h1>';
      html += '    <div style="font-size:12px; color:#475569; font-family:-apple-system, sans-serif;">';
      if (address) html += escapeHTML(address) + ' &nbsp;|&nbsp; ';
      if (phone) html += 'Ph: ' + escapeHTML(phone) + ' &nbsp;|&nbsp; ';
      if (email) html += 'Email: ' + escapeHTML(email);
      if (affiliation || udise) {
        html += '<br>';
        if (affiliation) html += 'Board Affiliation: ' + escapeHTML(affiliation);
        if (affiliation && udise) html += ' &nbsp;|&nbsp; ';
        if (udise) html += 'UDISE Code: ' + escapeHTML(udise);
      }
      html += '    </div>';
      html += '  </div>';

      // Title & Reference
      html += '  <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; font-family:-apple-system, sans-serif; margin-bottom:24px;">';
      html += '    <div><b>Certificate No:</b> ' + escapeHTML(certNo) + '</div>';
      if (isPrint) {
        html += '    <div><b>Date:</b> ' + escapeHTML(dateVal) + '</div>';
      } else {
        html += '    <div><b>Date:</b> <input type="date" id="cert-bonafide-date" class="form-input" style="display:inline-block; width:140px; padding:3px 6px; font-size:12px;" value="' + escapeHTML(dateVal) + '" onchange="DocumentsModule.renderCertificatePreview(\'bonafide\')"></div>';
      }
      html += '  </div>';

      html += '  <div style="text-align:center; margin-bottom:28px;">';
      html += '    <span style="display:inline-block; font-size:18px; font-weight:800; text-transform:uppercase; letter-spacing:2px; border-bottom:2px solid #0F172A; padding-bottom:4px; color:#0F172A;">BONAFIDE CERTIFICATE</span>';
      html += '  </div>';

      html += '  <div style="text-align:center; font-weight:700; font-size:14px; text-transform:uppercase; letter-spacing:1px; margin-bottom:24px; color:#334155;">';
      html += '    TO WHOMSOEVER IT MAY CONCERN';
      html += '  </div>';

      // Body Paragraph
      var dobText = formatDateWords(student.dateOfBirth);
      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:30px; text-indent:30px;">';
      html += '    This is to certify that <b>' + escapeHTML(sName) + '</b>, ' + escapeHTML(sonDaughter) + ' of <b>' + escapeHTML(pName) + '</b> and <b>' + escapeHTML(mName) + '</b>, bearing Admission Number <b>' + escapeHTML(adm) + '</b>, with Date of Birth <b>' + escapeHTML(dobText) + '</b>, is a bonafide student of <b>' + escapeHTML(schoolName) + '</b>.';
      html += '  </div>';
      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:30px; text-indent:30px;">';
      html += '    ' + escapeHTML(heShe) + ' is currently studying in <b>Class ' + escapeHTML(sClass) + '</b>, Section <b>' + escapeHTML(sSec) + '</b> during the Academic Year <b>' + escapeHTML(year) + '</b>.';
      html += '  </div>';

      html += '  <div style="font-size:14px; margin-bottom:40px;">';
      if (isPrint) {
        html += '    This certificate is issued on official request for the purpose of: <b>' + escapeHTML(purpose) + '</b>.';
      } else {
        html += '    This certificate is issued on official request for the purpose of: ';
        html += '    <select id="cert-bonafide-purpose" class="form-select" style="display:inline-block; width:200px; padding:4px 8px; font-size:13px; font-family:-apple-system, sans-serif;" onchange="DocumentsModule.renderCertificatePreview(\'bonafide\')">';
        var purposes = ['General Purpose', 'Bank Account', 'Scholarship', 'Passport', 'Other'];
        purposes.forEach(function(p) {
          html += '<option value="' + escapeHTML(p) + '"' + (p === purpose ? ' selected' : '') + '>' + escapeHTML(p) + '</option>';
        });
        html += '    </select>';
      }
      html += '  </div>';

      // Footer: Stamp & Signatures
      html += '  <div style="display:flex; justify-content:space-between; align-items:flex-end; margin-top:60px; font-family:-apple-system, sans-serif;">';
      html += '    <div style="width:130px; height:80px; border:1px dashed #94A3B8; border-radius:6px; display:flex; align-items:center; justify-content:center; text-align:center; font-size:11px; color:#64748B;">';
      html += '      [ School Seal / Stamp ]';
      html += '    </div>';
      html += '    <div style="text-align:right;">';
      if (signature) {
        html += '      <img src="' + signature + '" style="max-height:48px; max-width:180px; object-fit:contain; display:block; margin-left:auto; margin-bottom:4px;" />';
      } else {
        html += '      <div style="height:48px;"></div>';
      }
      html += '      <div style="border-top:1px solid #1E293B; padding-top:4px; font-weight:700; font-size:13px; min-width:160px;">';
      if (principalName) {
        html += '        ' + escapeHTML(principalName) + '<br>';
        html += '        <span style="font-size:11px; color:#64748B; font-weight:500;">Principal, ' + escapeHTML(schoolName) + '</span>';
      } else {
        html += '        <span style="font-size:13px; color:#1E293B; font-weight:700;">Principal</span><br>';
        html += '        <span style="font-size:11px; color:#64748B; font-weight:500;">' + escapeHTML(schoolName) + '</span>';
      }
      html += '      </div>';
      html += '    </div>';
      html += '  </div>';

      html += '</div>';

      return html;
    },

    // 4B — CHARACTER CERTIFICATE TEMPLATE
    buildCharacterHTML: function(student, isPrint) {
      var schoolName = getSchoolName();
      var logo = getSchoolLogo();
      var signature = getPrincipalSignature();
      var principalName = getPrincipalName();
      var year = getAcademicYear();
      var sName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'Student Name';
      var adm = student.admissionNumber || student.rollNumber || '001';
      var pName = student.parentName || 'Father';
      var gender = (student.gender || '').toLowerCase();
      var sonDaughter = (gender === 'female' || gender === 'girl') ? 'Daughter' : (gender === 'male' || gender === 'boy') ? 'Son' : 'Ward';
      var hisHer = (gender === 'female' || gender === 'girl') ? 'her' : 'his';
      var himHer = (gender === 'female' || gender === 'girl') ? 'her' : 'him';
      var heShe = (gender === 'female' || gender === 'girl') ? 'She' : 'He';
      var settings = getSettings();
      var address = settings.address || '';
      var phone = settings.phone || '';
      var email = settings.email || '';
      var today = (typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA');

      var dateVal = today;
      var dateInput = document.getElementById('cert-character-date');
      if (dateInput && dateInput.value) dateVal = dateInput.value;

      var fy = (typeof SchoolApp !== 'undefined' && SchoolApp.getFinancialYear) ? SchoolApp.getFinancialYear(dateVal) : (year.indexOf('-') !== -1 ? year : (year + '-' + String(parseInt(year, 10) + 1).slice(-2)));
      var certNo = student.characterCertNo;
      if (!certNo) {
        var nextSeq = 1;
        var store = getStore();
        if (store && Array.isArray(store.students)) {
          store.students.forEach(function(st) {
            if (st.characterCertNo && st.characterCertNo.startsWith('CHAR/' + fy + '/')) {
              var p = st.characterCertNo.split('/');
              var num = parseInt(p[2], 10);
              if (!isNaN(num) && num >= nextSeq) nextSeq = num + 1;
            }
          });
        }
        certNo = 'CHAR/' + fy + '/' + String(nextSeq).padStart(6, '0');
      }

      // Admission Date format
      var admDateText = 'April 2024';
      if (student.admissionDate) {
        var ad = new Date(student.admissionDate);
        if (!isNaN(ad.getTime())) {
          var monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
          admDateText = monthNames[ad.getMonth()] + ' ' + ad.getFullYear();
        }
      }

      var conduct = 'Good';
      var conductInput = document.getElementById('cert-character-conduct');
      if (conductInput) conduct = conductInput.value;

      var isActive = (student.status === 'Active' || !student.status);
      var studentStatusText = isActive ? 'is a student' : 'was a student';
      var leavingDateVal = student.leavingDate || student.tcDate || dateVal;
      var periodText = isActive ? ('from <b>' + escapeHTML(admDateText) + '</b> till date') : ('from <b>' + escapeHTML(admDateText) + '</b> to <b>' + escapeHTML(leavingDateVal) + '</b>');

      var html = '';
      html += '<div class="certificate character-cert" style="font-family:Georgia, serif; color:#1E293B; line-height:1.8; position:relative; box-sizing:border-box;">';

      // Letterhead
      html += '  <div style="text-align:center; border-bottom:2px solid #0F172A; padding-bottom:14px; margin-bottom:20px;">';
      if (logo) {
        html += '    <img src="' + logo + '" style="max-height:60px; max-width:180px; object-fit:contain; margin-bottom:8px;" />';
      }
      html += '    <h1 style="margin:0 0 4px 0; font-size:24px; font-weight:800; text-transform:uppercase; letter-spacing:1px; color:#0F172A;">' + escapeHTML(schoolName) + '</h1>';
      html += '    <div style="font-size:12px; color:#475569; font-family:-apple-system, sans-serif;">';
      if (address) html += escapeHTML(address) + ' &nbsp;|&nbsp; ';
      if (phone) html += 'Ph: ' + escapeHTML(phone) + ' &nbsp;|&nbsp; ';
      if (email) html += 'Email: ' + escapeHTML(email);
      html += '    </div>';
      html += '  </div>';

      // Title & Reference
      html += '  <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; font-family:-apple-system, sans-serif; margin-bottom:24px;">';
      html += '    <div><b>Certificate No:</b> ' + escapeHTML(certNo) + '</div>';
      if (isPrint) {
        html += '    <div><b>Date:</b> ' + escapeHTML(dateVal) + '</div>';
      } else {
        html += '    <div><b>Date:</b> <input type="date" id="cert-character-date" class="form-input" style="display:inline-block; width:140px; padding:3px 6px; font-size:12px;" value="' + escapeHTML(dateVal) + '" onchange="DocumentsModule.renderCertificatePreview(\'character\')"></div>';
      }
      html += '  </div>';

      html += '  <div style="text-align:center; margin-bottom:30px;">';
      html += '    <span style="display:inline-block; font-size:18px; font-weight:800; text-transform:uppercase; letter-spacing:2px; border-bottom:2px solid #0F172A; padding-bottom:4px; color:#0F172A;">CHARACTER CERTIFICATE</span>';
      html += '  </div>';

      // Body Paragraphs
      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:24px; text-indent:30px;">';
      html += '    This is to certify that <b>' + escapeHTML(sName) + '</b>, ' + escapeHTML(sonDaughter) + ' of <b>' + escapeHTML(pName) + '</b>, bearing Admission Number <b>' + escapeHTML(adm) + '</b>, ' + studentStatusText + ' of <b>' + escapeHTML(schoolName) + '</b> ' + periodText + '.';
      html += '  </div>';

      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:24px; text-indent:30px;">';
      if (isPrint) {
        html += '    During ' + escapeHTML(hisHer) + ' tenure at this institution, ' + escapeHTML(hisHer) + ' conduct and character have been found to be <b>' + escapeHTML(conduct) + '</b>.';
      } else {
        html += '    During ' + escapeHTML(hisHer) + ' tenure at this institution, ' + escapeHTML(hisHer) + ' conduct and character have been found to be ';
        html += '    <select id="cert-character-conduct" class="form-select" style="display:inline-block; width:140px; padding:3px 6px; font-size:13px; font-family:-apple-system, sans-serif;" onchange="DocumentsModule.renderCertificatePreview(\'character\')">';
        var conducts = ['Good', 'Very Good', 'Excellent'];
        conducts.forEach(function(c) {
          html += '<option value="' + escapeHTML(c) + '"' + (c === conduct ? ' selected' : '') + '>' + escapeHTML(c) + '</option>';
        });
        html += '    </select>';
      }
      html += '  </div>';

      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:24px; text-indent:30px;">';
      html += '    ' + escapeHTML(heShe) + ' bears a good moral character and ' + escapeHTML(hisHer) + ' behavior with teachers and fellow students has always been commendable.';
      html += '  </div>';

      html += '  <div style="font-size:15px; text-align:justify; margin-bottom:40px; text-indent:30px;">';
      html += '    We wish ' + escapeHTML(himHer) + ' all the best in ' + escapeHTML(hisHer) + ' future endeavors.';
      html += '  </div>';

      // Footer
      html += '  <div style="display:flex; justify-content:space-between; align-items:flex-end; margin-top:60px; font-family:-apple-system, sans-serif;">';
      html += '    <div style="width:130px; height:80px; border:1px dashed #94A3B8; border-radius:6px; display:flex; align-items:center; justify-content:center; text-align:center; font-size:11px; color:#64748B;">';
      html += '      [ School Seal / Stamp ]';
      html += '    </div>';
      html += '    <div style="text-align:right;">';
      if (signature) {
        html += '      <img src="' + signature + '" style="max-height:48px; max-width:180px; object-fit:contain; display:block; margin-left:auto; margin-bottom:4px;" />';
      } else {
        html += '      <div style="height:48px;"></div>';
      }
      html += '      <div style="border-top:1px solid #1E293B; padding-top:4px; font-weight:700; font-size:13px; min-width:160px;">';
      if (principalName) {
        html += '        ' + escapeHTML(principalName) + '<br>';
        html += '        <span style="font-size:11px; color:#64748B; font-weight:500;">Principal, ' + escapeHTML(schoolName) + '</span>';
      } else {
        html += '        <span style="font-size:13px; color:#1E293B; font-weight:700;">Principal</span><br>';
        html += '        <span style="font-size:11px; color:#64748B; font-weight:500;">' + escapeHTML(schoolName) + '</span>';
      }
      html += '      </div>';
      html += '    </div>';
      html += '  </div>';

      html += '</div>';

      return html;
    },

    // 4C — TRANSFER CERTIFICATE (TC) TEMPLATE
    buildTCHTML: function(student, isPrint) {
      var schoolName = getSchoolName();
      var logo = getSchoolLogo();
      var signature = getPrincipalSignature();
      var principalName = getPrincipalName();
      var year = getAcademicYear();
      var sName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'STUDENT NAME';
      var adm = student.admissionNumber || student.rollNumber || '001';
      var pName = student.parentName || 'Father Name';
      var mName = student.motherName || 'Mother Name';
      var dob = formatDateWords(student.dateOfBirth);
      var sClass = student.class || '—';
      var sSec = student.section || '—';
      var roll = student.rollNumber || '—';
      var admDate = student.admissionDate || '—';
      var settings = getSettings();
      var affiliation = settings.affiliation || 'State Board of Education';
      var udise = settings.udiseCode || '—';
      var today = (typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA');
      var yearNum = year.replace(/[^0-9]/g, '').substring(0, 4) || new Date().getFullYear();

      var tcNo = '';
      if (student.status === 'Left' && student.tcNumber) {
        tcNo = student.tcNumber;
      } else {
        var tcInput = document.getElementById('cert-tc-no');
        if (tcInput && tcInput.value.trim()) {
          tcNo = tcInput.value.trim();
        } else {
          var store = getStore();
          var maxSeq = 0;
          (store.students || []).forEach(function(st) {
            if (st.tcNumber) {
              var m = String(st.tcNumber).match(/(\d+)$/);
              if (m) {
                var num = parseInt(m[1], 10);
                if (num > maxSeq) maxSeq = num;
              }
            }
          });
          var nextSeq = maxSeq + 1;
          var padSeq = nextSeq < 1000 ? ('000' + nextSeq).slice(-4) : String(nextSeq);
          tcNo = 'TC-' + yearNum + '-' + padSeq;
        }
      }

      var reason = (student.status === 'Left' && student.tcReason) ? student.tcReason : 'On Request';
      var reasonInput = document.getElementById('cert-tc-reason');
      if (reasonInput) reason = reasonInput.value;

      var conduct = 'Good';
      var conductInput = document.getElementById('cert-tc-conduct');
      if (conductInput) conduct = conductInput.value;

      var remarks = (student.status === 'Left') ? '' : 'Promoted to next class';
      var remarksInput = document.getElementById('cert-tc-remarks');
      if (remarksInput) remarks = remarksInput.value;

      var dateLeaving = (student.status === 'Left' && student.leavingDate) ? student.leavingDate : today;
      var dateLeavingInput = document.getElementById('cert-tc-date-leaving');
      if (dateLeavingInput) dateLeaving = dateLeavingInput.value;

      var html = '';
      html += '<div class="certificate tc-cert" style="font-family:-apple-system, BlinkMacSystemFont, Roboto, sans-serif; color:#0F172A; line-height:1.5; position:relative; box-sizing:border-box;">';

      // Header
      html += '  <div style="text-align:center; border-bottom:2px solid #0F172A; padding-bottom:12px; margin-bottom:16px;">';
      if (logo) {
        html += '    <img src="' + logo + '" style="max-height:55px; max-width:160px; object-fit:contain; margin-bottom:6px;" />';
      }
      html += '    <h1 style="margin:0 0 4px 0; font-size:22px; font-weight:800; text-transform:uppercase; letter-spacing:0.5px;">' + escapeHTML(schoolName) + '</h1>';
      html += '    <div style="font-size:12px; color:#475569;">';
      if (settings.address) html += escapeHTML(settings.address) + ' &nbsp;|&nbsp; ';
      html += 'Board Affiliation: ' + escapeHTML(affiliation);
      html += '    </div>';
      html += '  </div>';

      // Title & Reference
      html += '  <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; margin-bottom:16px;">';
      if (isPrint || (student.status === 'Left' && student.tcNumber)) {
        html += '    <div><b>TC No:</b> ' + escapeHTML(tcNo) + '</div>';
      } else {
        html += '    <div><b>TC No:</b> <input type="text" id="cert-tc-no" class="form-input" style="padding:2px 8px; font-size:12px; font-weight:600; width:170px; display:inline-block;" value="' + escapeHTML(tcNo) + '" placeholder="TC-YYYY-XXXX" onchange="DocumentsModule.renderCertificatePreview(\'' + 'tc' + '\')"></div>';
      }
      html += '    <div><b>Date of Issue:</b> ' + escapeHTML(today) + '</div>';
      html += '  </div>';

      html += '  <div style="text-align:center; margin-bottom:18px;">';
      html += '    <span style="display:inline-block; font-size:16px; font-weight:800; text-transform:uppercase; letter-spacing:2px; border-bottom:2px solid #0F172A; padding-bottom:3px;">TRANSFER CERTIFICATE</span>';
      html += '  </div>';

      // 18 Formal Table Rows
      html += '  <table style="width:100%; border-collapse:collapse; font-size:11.5px; border:1px solid #CBD5E1; margin-bottom:16px;">';
      
      var rows = [
        ['1.', 'Name of School', schoolName],
        ['2.', 'Affiliation / Board', affiliation],
        ['3.', 'UDISE Code', udise],
        ['4.', 'Name of Student', '<b style="text-transform:uppercase;">' + escapeHTML(sName) + '</b>'],
        ['5.', "Father's / Guardian's Name", pName],
        ['6.', "Mother's Name", mName],
        ['7.', 'Date of Birth (in words & numerals)', dob],
        ['8.', 'Nationality', 'Indian'],
        ['9.', 'Date of First Admission to School', admDate],
        ['10.', 'Class in which admitted', 'Class ' + escapeHTML(student.admissionClass || sClass)],
        ['11.', 'Class in which student last studied', 'Class ' + escapeHTML(sClass) + ', Section ' + escapeHTML(sSec)],
        ['12.', 'Roll Number', roll],
        ['13.', 'Admission / Scholar Number', adm],
        ['14.', 'Date of Leaving the School', isPrint ? dateLeaving : '<input type="date" id="cert-tc-date-leaving" class="form-input" style="padding:2px 6px; font-size:11.5px; width:130px; display:inline-block;" value="' + escapeHTML(dateLeaving) + '" onchange="DocumentsModule.renderCertificatePreview(\'tc\')">', !isPrint],
        ['15.', 'Class studying at time of leaving', 'Class ' + escapeHTML(sClass) + ', Section ' + escapeHTML(sSec)],
        ['16.', 'Reason for Leaving the School', isPrint ? reason : '<select id="cert-tc-reason" class="form-select" style="padding:2px 6px; font-size:11.5px; width:180px; display:inline-block;" onchange="DocumentsModule.renderCertificatePreview(\'tc\')"><option value="Family Transfer"' + (reason==='Family Transfer'?' selected':'') + '>Family Transfer</option><option value="On Request"' + (reason==='On Request'?' selected':'') + '>On Request</option><option value="Course Completed"' + (reason==='Course Completed'?' selected':'') + '>Course Completed</option><option value="Withdrawn by Parents"' + (reason==='Withdrawn by Parents'?' selected':'') + '>Withdrawn by Parents</option><option value="Other"' + (reason==='Other'?' selected':'') + '>Other</option></select>', !isPrint],
        ['17.', 'General Conduct', isPrint ? conduct : '<select id="cert-tc-conduct" class="form-select" style="padding:2px 6px; font-size:11.5px; width:140px; display:inline-block;" onchange="DocumentsModule.renderCertificatePreview(\'tc\')"><option value="Good"' + (conduct==='Good'?' selected':'') + '>Good</option><option value="Satisfactory"' + (conduct==='Satisfactory'?' selected':'') + '>Satisfactory</option><option value="Excellent"' + (conduct==='Excellent'?' selected':'') + '>Excellent</option></select>', !isPrint],
        ['18.', 'Any Other Remarks', isPrint ? remarks : '<input type="text" id="cert-tc-remarks" class="form-input" style="padding:2px 6px; font-size:11.5px; width:220px; display:inline-block;" value="' + escapeHTML(remarks) + '" onchange="DocumentsModule.renderCertificatePreview(\'tc\')">', !isPrint]
      ];

      rows.forEach(function(r, idx) {
        var bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        html += '    <tr style="background:' + bg + '; border-bottom:1px solid #E2E8F0;">';
        html += '      <td style="padding:5px 8px; width:35px; color:#64748B; font-weight:600; border-right:1px solid #E2E8F0;">' + r[0] + '</td>';
        html += '      <td style="padding:5px 10px; width:260px; color:#475569; font-weight:600; border-right:1px solid #E2E8F0;">' + r[1] + '</td>';
        var cellContent = (r[3] || r[1] === 'Name of Student') ? r[2] : escapeHTML(r[2]);
        html += '      <td style="padding:5px 10px; color:#0F172A;">' + cellContent + '</td>';
        html += '    </tr>';
      });

      html += '  </table>';

      html += '  <div style="font-size:11.5px; color:#475569; margin-bottom:24px; font-style:italic;">';
      html += '    Certified that the above particulars are in accordance with the school registers and records.';
      html += '  </div>';

      // Footer
      html += '  <div style="display:flex; justify-content:space-between; align-items:flex-end; font-size:11px;">';
      html += '    <div style="width:130px; height:75px; border:1px dashed #94A3B8; border-radius:6px; display:flex; align-items:center; justify-content:center; text-align:center; font-size:10.5px; color:#64748B;">';
      html += '      [ School Seal / Stamp ]';
      html += '    </div>';
      html += '    <div style="text-align:right;">';
      if (signature) {
        html += '      <img src="' + signature + '" style="max-height:44px; max-width:160px; object-fit:contain; display:block; margin-left:auto; margin-bottom:4px;" />';
      } else {
        html += '      <div style="height:44px;"></div>';
      }
      html += '      <div style="border-top:1px solid #1E293B; padding-top:4px; font-weight:700; font-size:12px; min-width:160px;">';
      html += '        Signature of Principal<br>';
      html += '        <span style="font-size:10px; color:#64748B; font-weight:400;">' + (principalName ? escapeHTML(principalName) + ' &bull; ' : '') + escapeHTML(schoolName) + '</span>';
      html += '      </div>';
      html += '    </div>';
      html += '  </div>';

      html += '  <div style="font-size:9.5px; color:#94A3B8; text-align:center; margin-top:16px;">';
      html += '    NOTE: This Transfer Certificate is official and valid only when bearing the official school stamp and Principal\'s signature.';
      html += '  </div>';

      html += '</div>';

      return html;
    },

    printCurrentCertificate: async function(certType) {
      if (!selectedStudent) {
        SchoolApp.showToast('Please select a student first.', 'warning');
        return;
      }

      var self = this;

      if (certType === 'tc') {
        var tcInput = document.getElementById('cert-tc-no');
        var tcNo = tcInput ? tcInput.value.trim() : (selectedStudent.tcNumber || '');
        if (!tcNo) {
          var yearNum = getAcademicYear().replace(/[^0-9]/g, '').substring(0, 4) || new Date().getFullYear();
          tcNo = 'TC-' + yearNum + '-0001';
        }

        var dateLeavingInput = document.getElementById('cert-tc-date-leaving');
        var dateLeaving = dateLeavingInput ? dateLeavingInput.value : (selectedStudent.leavingDate || ((typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA')));

        var reasonInput = document.getElementById('cert-tc-reason');
        var reason = reasonInput ? reasonInput.value : (selectedStudent.tcReason || 'On Request');

        var allStoreStudents = getStore().students || [];
        var dup = allStoreStudents.find(function(s) {
          return s.id !== selectedStudent.id && s.tcNumber && s.tcNumber.trim().toLowerCase() === tcNo.toLowerCase();
        });
        if (dup) {
          var dupName = dup.name || ((dup.firstName || '') + ' ' + (dup.lastName || '')).trim();
          SchoolApp.showToast('Duplicate TC Number: "' + tcNo + '" is already assigned to ' + dupName + '. TC numbers must be unique within the school.', 'error');
          return;
        }

        var markLeftCheckbox = document.getElementById('cert-tc-mark-left');
        var shouldMarkLeft = markLeftCheckbox && markLeftCheckbox.checked && selectedStudent.status !== 'Left';

        if (shouldMarkLeft) {
          var stuName = selectedStudent.name || ((selectedStudent.firstName || '') + ' ' + (selectedStudent.lastName || '')).trim();
          SchoolApp.showConfirm(
            'Mark this student as Left (TC Issued)?\n\nStudent: ' + stuName + '\nTC Number: ' + tcNo + '\nLeaving Date: ' + dateLeaving + '\n\nThis will update student status to Left and save TC details. Existing dues remain collectable.',
            async function() {
              var schoolId = SchoolApp.currentSchoolId || (SchoolApp.store && SchoolApp.store.currentSchoolId);
              var today = (typeof SchoolApp !== 'undefined' && SchoolApp.getLocalDateString) ? SchoolApp.getLocalDateString() : new Date().toLocaleDateString('en-CA');
              var nowIso = new Date().toISOString();
              var updates = {
                status: 'Left',
                tcNumber: tcNo,
                tcDate: today,
                leavingDate: dateLeaving,
                tcReason: reason,
                statusDate: nowIso
              };
              if (typeof SchoolApp.saveStudentStatus === 'function') {
                await SchoolApp.saveStudentStatus(schoolId, selectedStudent.id, updates);
              }
              Object.assign(selectedStudent, updates);
              var printHtml = self.buildTCHTML(selectedStudent, true);
              self.printDocument(printHtml, 'portrait', '15mm');
              SchoolApp.showToast('Transfer Certificate issued and student marked as Left.', 'success');
              self.selectStudentForCert(selectedStudent.id, 'tc');
            }
          );
          return;
        } else {
          var printHtml = this.buildTCHTML(selectedStudent, true);
          this.printDocument(printHtml, 'portrait', '15mm');
          return;
        }
      }

      var html = '';
      if (certType === 'bonafide' || certType === 'character') {
        var propName = certType === 'character' ? 'characterCertNo' : 'bonafideCertNo';
        if (!selectedStudent[propName]) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            if (window.SchoolApp && typeof window.SchoolApp.showToast === 'function') {
              window.SchoolApp.showToast('No internet — certificate serial number needs a connection. Nothing was saved. Please retry when online.', 'error');
            }
            return;
          }
          if (window.SchoolApp && typeof window.SchoolApp.generateCertificateNumber === 'function') {
            var assignedNo = null;
            try {
              var dateInputEl = document.getElementById('cert-' + certType + '-date');
              var certDate = (dateInputEl && dateInputEl.value) || undefined;
              assignedNo = await window.SchoolApp.generateCertificateNumber(certType, selectedStudent, certDate);
            } catch (e) {
              console.warn('[Documents] Failed to generate certificate serial:', e);
              assignedNo = null;
            }
            if (!assignedNo) {
              return;
            }
            selectedStudent[propName] = assignedNo;
          }
        }
        if (certType === 'bonafide') {
          html = this.buildBonafideHTML(selectedStudent, true);
        } else {
          html = this.buildCharacterHTML(selectedStudent, true);
        }
      }

      this.printDocument(html, 'portrait', '15mm');
    },

    // =========================================================================
    // PHASE 5 — STUDENT ID CARD GENERATOR FLOW
    // =========================================================================
    showIDCardFlow: function(withParentPhoto) {
      console.log('[DocumentsModule] showIDCardFlow invoked, withParentPhoto:', withParentPhoto);
      var store = getStore();
      var panel = document.getElementById('docs-workflow-panel');
      if (!panel) {
        console.error('[DocumentsModule] #docs-workflow-panel element not found!');
        return;
      }

      var studentClasses = Array.from(new Set((store.students || []).map(function(s) { return String(s.class || '').trim(); }).filter(Boolean))).sort(function(a,b) {
        var numA = parseInt(a, 10), numB = parseInt(b, 10);
        return (!isNaN(numA) && !isNaN(numB)) ? numA - numB : a.localeCompare(b);
      });
      var classes = (store.settings && Array.isArray(store.settings.classes) && store.settings.classes.length > 0)
        ? store.settings.classes
        : (studentClasses.length > 0 ? studentClasses : ['1', '2', '3', '4', '5']);

      var studentSections = Array.from(new Set((store.students || []).map(function(s) { return String(s.section || '').trim(); }).filter(Boolean))).sort();
      var sections = (store.settings && Array.isArray(store.settings.sections) && store.settings.sections.length > 0)
        ? store.settings.sections
        : (studentSections.length > 0 ? studentSections : ['A', 'B', 'C']);

      var html = '';
      html += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; border-bottom:1px solid var(--border-color); padding-bottom:12px;">';
      html += '  <h3 style="margin:0; font-size:18px; font-weight:700; display:flex; align-items:center; gap:8px;">';
      html += '    <span>🪪</span> ' + (withParentPhoto ? 'Student ID Card (With Parent Photo)' : 'Student ID Card (Standard)');
      html += '  </h3>';
      html += '  <button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'docs-workflow-panel\').classList.add(\'hidden\');">Close</button>';
      html += '</div>';

      // Controls Bar
      html += '<div style="background:var(--bg-primary); border:1px solid var(--border-color); border-radius:10px; padding:18px; margin-bottom:20px;">';
      html += '  <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:14px; align-items:flex-end;">';

      // Template Toggle
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">ID Card Template</label>';
      html += '      <div style="display:flex; gap:6px;">';
      html += '        <button type="button" class="btn ' + (!withParentPhoto ? 'btn-primary' : 'btn-secondary') + ' btn-sm" style="flex:1;" onclick="DocumentsModule.selectWorkflow(\'id-standard\')">Standard</button>';
      html += '        <button type="button" class="btn ' + (withParentPhoto ? 'btn-primary' : 'btn-secondary') + ' btn-sm" style="flex:1;" onclick="DocumentsModule.selectWorkflow(\'id-parent\')">+ Parent Photo</button>';
      html += '      </div>';
      html += '    </div>';

      // Class Filter
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">Class</label>';
      html += '      <select id="id-class-select" class="form-select" onchange="DocumentsModule.updateIDCardPreview(' + withParentPhoto + ')">';
      html += '        <option value="ALL">All Classes</option>';
      classes.forEach(function(c) {
        html += '        <option value="' + escapeHTML(c) + '">Class ' + escapeHTML(c) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      // Section Filter
      html += '    <div>';
      html += '      <label class="form-label" style="font-size:12px;">Section</label>';
      html += '      <select id="id-section-select" class="form-select" onchange="DocumentsModule.updateIDCardPreview(' + withParentPhoto + ')">';
      html += '        <option value="ALL">All Sections</option>';
      sections.forEach(function(s) {
        html += '        <option value="' + escapeHTML(s) + '">Section ' + escapeHTML(s) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      // Action Buttons: Generate Preview & Print Batch (responsive, no overflow)
      html += '    <div style="display:flex; flex-wrap:wrap; gap:8px;">';
      html += '      <button type="button" class="btn btn-secondary" id="btn-generate-id-preview" style="flex:1; min-width:140px; height:38px; display:inline-flex; align-items:center; justify-content:center; gap:6px; white-space:nowrap;" onclick="DocumentsModule.updateIDCardPreview(' + withParentPhoto + ')">';
      html += '        <span class="material-icons-round" style="font-size:16px;">visibility</span> Generate Preview';
      html += '      </button>';
      html += '      <button type="button" class="btn btn-primary" id="btn-print-id-batch" style="flex:1; min-width:140px; height:38px; display:inline-flex; align-items:center; justify-content:center; gap:6px; white-space:nowrap;" onclick="DocumentsModule.printIDCards(' + withParentPhoto + ')">';
      html += '        <span class="material-icons-round" style="font-size:16px;">print</span> Print Batch (4/A4)';
      html += '      </button>';
      html += '    </div>';

      html += '  </div>';
      html += '</div>';

      // Count badge & Cards Preview Grid
      html += '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:6px;">';
      html += '  <div id="id-student-count-badge" style="font-size:13px; font-weight:600; color:var(--text-secondary);">Loading ID cards...</div>';
      html += '  <div style="font-size:11px; color:var(--text-secondary);">Cards: 85.6mm &times; 54mm (credit-card size)</div>';
      html += '</div>';

      // Responsive grid: 3 cols desktop → 2 tablet → 1 mobile
      html += '<div id="id-cards-grid" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(280px, 1fr)); gap:16px; max-height:720px; overflow-y:auto; padding:4px;"></div>';

      panel.innerHTML = html;

      this.updateIDCardPreview(withParentPhoto);
    },

    getFilteredIDStudents: function() {
      var classSelect = document.getElementById('id-class-select');
      var secSelect = document.getElementById('id-section-select');
      var selectedClass = classSelect ? classSelect.value : 'ALL';
      var selectedSec = secSelect ? secSelect.value : 'ALL';

      var allStudents = getAllStudents();
      console.log('[DocumentsModule] getFilteredIDStudents:', { selectedClass: selectedClass, selectedSec: selectedSec, totalStudents: allStudents.length });
      var filtered = allStudents.filter(function(st) {
        var matchClass = (selectedClass === 'ALL' || String(st.class || '').trim().toLowerCase() === String(selectedClass).trim().toLowerCase());
        var matchSec = (selectedSec === 'ALL' || String(st.section || '').trim().toLowerCase() === String(selectedSec).trim().toLowerCase());
        return matchClass && matchSec;
      });
      console.log('[DocumentsModule] filtered students count:', filtered.length);
      return filtered;
    },

    buildIDCardHTML: function(student, withParentPhoto, isPrint) {
      var schoolName = getSchoolName();
      var logo = getSchoolLogo();
      var year = getAcademicYear();
      var schoolPhone = getSchoolPhone();
      var schoolAddress = getSchoolAddress();
      var sName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'STUDENT NAME';
      var initials = getStudentInitials(sName);
      var sParentInitials = (student.parentName || 'PG').trim().split(/\s+/).map(function(w) { return w[0] || ''; }).join('').substring(0, 2).toUpperCase() || 'PG';
      var roll = student.rollNumber || '\u2014';
      var sClass = student.class || '\u2014';
      var sSec = student.section || '\u2014';
      var phone = student.parentPhone || student.phone || '\u2014';
      var parentName = student.parentName || 'Parent / Guardian';
      var address = (student.address || '').replace(/\n/g, ', ').trim();

      // Gradient header colors
      var headerGrad = 'linear-gradient(135deg,#1a3a6b 0%,#1a5276 60%,#0d6e7a 100%)';

      var cardWidth = isPrint ? '85.6mm' : '100%';
      var cardMinH  = isPrint ? '54mm'   : '190px';

      var card = '';
      card += '<div class="id-card" style="width:' + cardWidth + '; min-height:' + cardMinH + '; border:none; border-radius:10px; background:#FFF; color:#0F172A; font-family:-apple-system,BlinkMacSystemFont,Roboto,sans-serif; position:relative; overflow:hidden; box-sizing:border-box; display:flex; flex-direction:column; page-break-inside:avoid; break-inside:avoid; box-shadow:' + (isPrint ? '0 0 0 1.5px #1a3a6b' : '0 4px 16px rgba(26,58,107,0.18)') + ';">';

      // Header Band
      card += '  <div style="background:' + headerGrad + '; color:#FFF; padding:7px 10px 6px; display:flex; align-items:center; gap:8px; flex-shrink:0;">';
      if (logo) {
        card += '    <img src="' + logo + '" style="width:30px; height:30px; object-fit:contain; background:rgba(255,255,255,0.92); border-radius:50%; padding:2px; flex-shrink:0;" />';
      } else {
        card += '    <div style="width:30px; height:30px; background:rgba(255,255,255,0.2); border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:800; flex-shrink:0;">' + escapeHTML((schoolName || 'S')[0]) + '</div>';
      }
      card += '    <div style="flex:1; min-width:0;">';
      card += '      <div style="font-size:10.5px; font-weight:800; text-transform:uppercase; letter-spacing:0.4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; line-height:1.2;">' + escapeHTML(schoolName) + '</div>';
      card += '      <div style="font-size:7.5px; color:rgba(255,255,255,0.75); margin-top:1px;">STUDENT IDENTITY CARD &nbsp;&middot;&nbsp; ' + escapeHTML(year) + '</div>';
      card += '    </div>';
      card += '  </div>';

      // Accent Line
      card += '  <div style="height:2px; background:linear-gradient(90deg,#0d6e7a,#1a3a6b,#f59e0b); flex-shrink:0;"></div>';

      // Body
      card += '  <div style="padding:8px 10px; display:flex; align-items:flex-start; gap:9px; flex:1;">';

      // Student Photo (52x62, larger than before)
      if (student.photoUrl) {
        card += '    <img src="' + student.photoUrl + '" style="width:52px; height:62px; object-fit:cover; border:2px solid #1a3a6b; border-radius:6px; flex-shrink:0;" />';
      } else {
        card += '    <div style="width:52px; height:62px; background:linear-gradient(135deg,#EFF6FF,#DBEAFE); border:2px solid #93C5FD; border-radius:6px; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; flex-shrink:0;">';
        card += '      <span style="font-size:18px; font-weight:800; color:#1a3a6b; line-height:1;">' + escapeHTML(initials) + '</span>';
        card += '      <span style="font-size:6.5px; color:#3B82F6; margin-top:3px; line-height:1; font-weight:600;">PHOTO</span>';
        card += '    </div>';
      }

      // Middle: Student Info
      card += '    <div style="flex:1; min-width:0; font-size:9.5px; line-height:1.4;">';
      card += '      <div style="font-size:11.5px; font-weight:800; color:#1a3a6b; text-transform:uppercase; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-bottom:2px;">' + escapeHTML(sName) + '</div>';
      card += '      <div style="display:flex; gap:10px; margin-bottom:1px;">';
      card += '        <span><span style="color:#64748B;">Class:</span> <b style="color:#0F172A;">' + escapeHTML(sClass) + '</b></span>';
      card += '        <span><span style="color:#64748B;">Sec:</span> <b style="color:#0F172A;">' + escapeHTML(sSec) + '</b></span>';
      card += '      </div>';
      card += '      <div style="margin-bottom:1px;"><span style="color:#64748B;">Roll No:</span> <b style="color:#0F172A;">' + escapeHTML(roll) + '</b></div>';
      // Emergency Contact
      card += '      <div style="margin-top:4px; border-top:1px solid #E2E8F0; padding-top:3px;">';
      card += '        <div style="font-size:7.5px; font-weight:700; color:#DC2626; text-transform:uppercase; letter-spacing:0.3px; margin-bottom:1px;">&#9889; Emergency Contact</div>';
      card += '        <div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600; color:#1a3a6b; font-size:9px;">' + escapeHTML(parentName) + '</div>';
      card += '        <div style="color:#0F172A; font-weight:700; font-size:10px;">' + escapeHTML(phone) + '</div>';
      card += '      </div>';
      card += '    </div>';

      // Parent Photo Column
      if (withParentPhoto) {
        card += '    <div style="width:46px; text-align:center; flex-shrink:0; display:flex; flex-direction:column; align-items:center; gap:3px;">';
        if (student.parentPhotoUrl) {
          card += '      <img src="' + student.parentPhotoUrl + '" style="width:40px; height:48px; object-fit:cover; border:2px solid #0d6e7a; border-radius:5px;" />';
        } else {
          card += '      <div style="width:40px; height:48px; background:linear-gradient(135deg,#F0FDF4,#DCFCE7); border:2px solid #86EFAC; border-radius:5px; display:flex; flex-direction:column; align-items:center; justify-content:center;">';
          card += '        <span style="font-size:14px; font-weight:800; color:#0d6e7a; line-height:1;">' + escapeHTML(sParentInitials) + '</span>';
          card += '        <span style="font-size:6px; color:#059669; line-height:1; font-weight:600; margin-top:2px;">PARENT</span>';
          card += '      </div>';
        }
        card += '      <div style="font-size:7px; color:#374151; font-weight:600; max-width:46px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; text-align:center; line-height:1.2;">' + escapeHTML((parentName.split(' ')[0]) || 'Parent') + '</div>';
        card += '    </div>';
      }

      card += '  </div>';

      // Footer Band — address + school phone
      var footerParts = [];
      if (address) footerParts.push('\u{1F3E0} ' + address.substring(0, 48) + (address.length > 48 ? '\u2026' : ''));
      if (schoolPhone) footerParts.push('\u{1F4DE} School: ' + schoolPhone);
      var footerText = footerParts.join('  \u00B7  ') || 'STUDENT IDENTITY CARD';

      card += '  <div style="background:linear-gradient(135deg,#1a3a6b,#0d6e7a); color:rgba(255,255,255,0.9); padding:3px 8px; font-size:7px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex-shrink:0;">';
      card += '    ' + escapeHTML(footerText);
      card += '  </div>';

      card += '</div>';

      return card;
    },

    updateIDCardPreview: function(withParentPhoto) {
      var grid = document.getElementById('id-cards-grid');
      var badge = document.getElementById('id-student-count-badge');
      if (!grid) {
        console.error('[DocumentsModule] #id-cards-grid not found in DOM!');
        return;
      }

      var students = this.getFilteredIDStudents();
      console.log('[DocumentsModule] updateIDCardPreview rendering', students.length, 'cards.');

      if (badge) {
        badge.innerHTML = '<span class="material-icons-round" style="font-size:16px; vertical-align:middle; color:var(--accent-primary);">groups</span> <b>' + students.length + '</b> card(s) ready for preview &amp; print';
      }

      if (students.length === 0) {
        grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; padding:35px 20px; color:var(--text-secondary); background:var(--bg-primary); border-radius:10px; border:1px dashed var(--border-color);">' +
          '<span class="material-icons-round" style="font-size:36px; color:var(--text-secondary); opacity:0.6; margin-bottom:8px;">badge</span>' +
          '<div style="font-weight:600; font-size:14px; color:var(--text-primary); margin-bottom:4px;">No Matching Students Found</div>' +
          '<div style="font-size:12px;">No active students match the selected class and section filter.</div>' +
          '</div>';
        return;
      }

      var html = '';
      students.forEach(function(st) {
        html += DocumentsModule.buildIDCardHTML(st, withParentPhoto, false);
      });

      grid.innerHTML = html;
    },

    printIDCards: function(withParentPhoto) {
      var students = this.getFilteredIDStudents();
      if (students.length === 0) {
        SchoolApp.showToast('No students to print.', 'warning');
        return;
      }

      // 4 cards per A4 landscape page (2x2 grid)
      var pagesHTML = '';
      for (var i = 0; i < students.length; i += 4) {
        var pageCards = '';
        for (var j = 0; j < 4; j++) {
          if (students[i + j]) {
            pageCards += this.buildIDCardHTML(students[i + j], withParentPhoto, true);
          } else {
            // Empty placeholder to preserve 2x2 grid alignment
            pageCards += '<div style="width:85.6mm; height:54mm; visibility:hidden;"></div>';
          }
        }

        var pageBreak = (i + 4 < students.length) ? 'page-break' : '';
        pagesHTML += '<div class="' + pageBreak + '" style="width:100%; min-height:190mm; display:grid; grid-template-columns:repeat(2, 85.6mm); gap:6mm 10mm; justify-content:center; align-content:center; padding:8mm; box-sizing:border-box;">' + pageCards + '</div>';
      }

      this.printDocument(pagesHTML, 'landscape', '8mm');
    },

    // =========================================================================
    // SHARED PRINT VIA BLOB PATTERN
    // =========================================================================
    printDocument: function(htmlContent, orientation, pageMargin) {
      orientation = orientation || 'portrait';
      pageMargin = pageMargin || '8mm';

      var fullHtml = '<!DOCTYPE html>' +
        '<html>' +
        '<head>' +
        '  <meta charset="UTF-8">' +
        '  <title>Document Print - Pitthu ERP</title>' +
        '  <style>' +
        '    @page { size: A4 ' + orientation + '; margin: ' + pageMargin + '; }' +
        '    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }' +
        '    body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111827; background: #FFF; }' +
        '    .no-print { display: none !important; }' +
        '    .page-break { page-break-after: always; break-after: page; }' +
        '  </style>' +
        '</head>' +
        '<body>' + htmlContent + '</body>' +
        '</html>';

      try {
        var blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var win = window.open(url, '_blank');
        if (win) {
          win.onload = function() {
            win.focus();
            var doPrint = function() {
              try { win.print(); } catch(e) {}
              URL.revokeObjectURL(url);
            };
            var imgs = Array.from((win.document && win.document.images) || []);
            var pending = imgs.filter(function(img) { return !img.complete; });
            if (pending.length === 0) {
              setTimeout(doPrint, 150);
            } else {
              var count = 0;
              var timeout = setTimeout(doPrint, 3000);
              pending.forEach(function(img) {
                var onDone = function() {
                  img.removeEventListener('load', onDone);
                  img.removeEventListener('error', onDone);
                  count++;
                  if (count >= pending.length) {
                    clearTimeout(timeout);
                    doPrint();
                  }
                };
                img.addEventListener('load', onDone);
                img.addEventListener('error', onDone);
              });
            }
          };
        } else {
          // Popup blocked fallback: hidden iframe print
          var iframe = document.createElement('iframe');
          iframe.style.position = 'fixed';
          iframe.style.right = '0';
          iframe.style.bottom = '0';
          iframe.style.width = '0';
          iframe.style.height = '0';
          iframe.style.border = '0';
          document.body.appendChild(iframe);
          iframe.contentWindow.document.open();
          iframe.contentWindow.document.write(fullHtml);
          iframe.contentWindow.document.close();
          iframe.contentWindow.focus();
          setTimeout(function() {
            iframe.contentWindow.print();
            setTimeout(function() {
              document.body.removeChild(iframe);
              URL.revokeObjectURL(url);
            }, 1000);
          }, 350);
        }
      } catch (err) {
        console.error('Print generation failed:', err);
        if (window.SchoolApp && SchoolApp.showToast) {
          SchoolApp.showToast('Unable to launch print window: ' + err.message, 'error');
        }
      }
    }
  };

  // Expose to window and register with SchoolApp
  window.DocumentsModule = DocumentsModule;
  if (window.SchoolApp && SchoolApp.registerModule) {
    SchoolApp.registerModule('documents', DocumentsModule);
  }

})();
