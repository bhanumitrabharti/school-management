/**
 * Homework Module
 * - Teachers: create/edit/soft-delete homework only for their own mapped class-section-subject or classTeacherOf classes
 * - Admin: view/filter all classes/subjects/teachers/dates, create/edit/soft-delete, WhatsApp daily dispatch
 * - Copy for WhatsApp group (per class, per day) — zero PII
 * - Respects feature toggle settings.homeworkEnabled (default OFF) and online-only write rule
 */

(function() {
  'use strict';

  var hwState = {
    items: [],
    loading: false,
    loadedSchoolId: null,
    range: 'today', // 'today' | 'week' | 'all'
    filterClass: '',
    filterSubject: '',
    filterTeacher: '',
    editingId: null,
    pendingFiles: [],
    existingAttachments: [],
    whatsappPreview: ''
  };

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normClass(val) {
    return String(val || '').trim().toLowerCase().replace(/^class\s+/i, '').trim();
  }

  function normSection(val) {
    return String(val || '').trim().toLowerCase();
  }

  function normSubject(val) {
    return String(val || '').trim().toLowerCase();
  }

  function formatClassSecLabel(cls, sec) {
    var base = window.formatClassLabel ? window.formatClassLabel(cls) : ('Class ' + String(cls || '').trim());
    return sec ? (base + ' - ' + sec) : base;
  }

  function getLocalDateStr(offsetDays) {
    var d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function formatDDMMYYYY(iso) {
    var p = String(iso || '').slice(0, 10).split('-');
    return p.length === 3 ? (p[2] + '-' + p[1] + '-' + p[0]) : String(iso || '');
  }

  function getSchoolSettings() {
    return (window.SchoolApp && SchoolApp.store && SchoolApp.store.settings) || {};
  }

  function getSchoolSubjects() {
    var s = getSchoolSettings();
    if (Array.isArray(s.subjects) && s.subjects.length > 0) {
      return s.subjects.map(function(x) {
        return typeof x === 'string' ? x.trim() : String((x && (x.name || x.subjectName || x.id)) || '').trim();
      }).filter(Boolean);
    }
    return ['Mathematics', 'Science', 'English', 'Hindi', 'Social Science', 'Computer Science'];
  }

  function getSchoolClassSections() {
    var s = getSchoolSettings();
    var list = [];
    var seen = new Set();
    var classes = Array.isArray(s.classes) ? s.classes : [];
    var defaultSecs = Array.isArray(s.sections) && s.sections.length > 0 ? s.sections : ['A'];

    classes.forEach(function(c) {
      var clsName = (typeof c === 'object' && c) ? (c.name || c.class || '') : String(c || '');
      clsName = String(clsName).trim();
      if (!clsName) return;
      var secs = (typeof c === 'object' && c && Array.isArray(c.sections) && c.sections.length > 0) ? c.sections : defaultSecs;
      secs.forEach(function(sec) {
        var cleanSec = String(sec || '').trim();
        var key = normClass(clsName) + '::' + normSection(cleanSec);
        if (!seen.has(key)) {
          seen.add(key);
          list.push({ class: clsName, section: cleanSec, key: key });
        }
      });
    });

    // If settings.classes is empty, derive from students
    if (list.length === 0 && SchoolApp.store && Array.isArray(SchoolApp.store.students)) {
      SchoolApp.store.students.forEach(function(st) {
        if (!st || st.class === undefined) return;
        var clsName = String(st.class).trim();
        var secName = String(st.section || 'A').trim();
        var key = normClass(clsName) + '::' + normSection(secName);
        if (!seen.has(key)) {
          seen.add(key);
          list.push({ class: clsName, section: secName, key: key });
        }
      });
    }
    return list;
  }

  function resolveCurrentTeacherRecord() {
    if (!SchoolApp.isTeacher || !SchoolApp.isTeacher()) return null;
    var u = SchoolApp.currentUser || {};
    var teachers = (SchoolApp.store && Array.isArray(SchoolApp.store.teachers)) ? SchoolApp.store.teachers : [];
    var match = teachers.find(function(t) {
      return t && ((u.id && t.id === u.id) || (u.email && String(t.email || '').trim().toLowerCase() === String(u.email).trim().toLowerCase()));
    });
    return match || u;
  }

  function getTeacherAllowedScope() {
    var allCS = getSchoolClassSections();
    var allSubs = getSchoolSubjects();
    if (!SchoolApp.isTeacher || !SchoolApp.isTeacher()) {
      return {
        isAdmin: true,
        classSections: allCS,
        subjectsByClassKey: null
      };
    }

    var teacher = resolveCurrentTeacherRecord() || {};
    var ctKeys = new Set();
    var subByClassKey = new Map();
    var classMetaByKey = new Map();

    allCS.forEach(function(cs) {
      classMetaByKey.set(cs.key, cs);
    });

    (teacher.classTeacherOf || []).forEach(function(ct) {
      if (!ct || ct.class === undefined) return;
      var k = normClass(ct.class) + '::' + normSection(ct.section || '');
      ctKeys.add(k);
      if (!classMetaByKey.has(k)) {
        classMetaByKey.set(k, { class: String(ct.class).trim(), section: String(ct.section || '').trim(), key: k });
      }
      var set = subByClassKey.get(k) || new Set();
      allSubs.forEach(function(sb) { set.add(sb); });
      subByClassKey.set(k, set);
    });

    var stList = Array.isArray(teacher.subjectTeacherOf) ? teacher.subjectTeacherOf : [];
    stList.forEach(function(st) {
      if (!st || st.class === undefined || !st.subject) return;
      var k = normClass(st.class) + '::' + normSection(st.section || '');
      if (!classMetaByKey.has(k)) {
        classMetaByKey.set(k, { class: String(st.class).trim(), section: String(st.section || '').trim(), key: k });
      }
      var set = subByClassKey.get(k) || new Set();
      set.add(String(st.subject).trim());
      subByClassKey.set(k, set);
    });

    // Legacy fallback: assignedClasses + comma-separated teacher.subject
    if (stList.length === 0 && Array.isArray(teacher.assignedClasses) && teacher.subject) {
      var legSubs = String(teacher.subject).split(',').map(function(x) { return x.trim(); }).filter(Boolean);
      teacher.assignedClasses.forEach(function(ac) {
        if (!ac || ac.class === undefined) return;
        var k = normClass(ac.class) + '::' + normSection(ac.section || '');
        if (!classMetaByKey.has(k)) {
          classMetaByKey.set(k, { class: String(ac.class).trim(), section: String(ac.section || '').trim(), key: k });
        }
        var set = subByClassKey.get(k) || new Set();
        legSubs.forEach(function(sb) { set.add(sb); });
        subByClassKey.set(k, set);
      });
    }

    var allowedCS = Array.from(subByClassKey.keys()).map(function(k) {
      return classMetaByKey.get(k);
    }).filter(Boolean);

    var formattedMap = new Map();
    subByClassKey.forEach(function(sSet, k) {
      formattedMap.set(k, Array.from(sSet));
    });

    return {
      isAdmin: false,
      classTeacherKeys: ctKeys,
      classSections: allowedCS,
      subjectsByClassKey: formattedMap
    };
  }

  function canModifyHomework(hw) {
    if (SchoolApp.isImpersonating) return false;
    if (SchoolApp.isAdmin() && !SchoolApp.isTeacher()) return true;
    var scope = getTeacherAllowedScope();
    if (scope.isAdmin) return true;
    var ck = normClass(hw.class) + '::' + normSection(hw.section || '');
    if (scope.classTeacherKeys && scope.classTeacherKeys.has(ck)) return true;
    var allowedSubs = scope.subjectsByClassKey ? scope.subjectsByClassKey.get(ck) : null;
    if (!allowedSubs) return false;
    var targetSub = normSubject(hw.subjectName || '');
    return allowedSubs.some(function(s) { return normSubject(s) === targetSub; });
  }

  async function loadHomeworkList(force) {
    var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || '';
    if (!schoolId || !SchoolApp.isHomeworkEnabled || !SchoolApp.isHomeworkEnabled()) {
      hwState.items = [];
      return [];
    }
    if (!force && hwState.loadedSchoolId === schoolId && hwState.items.length > 0) {
      return hwState.items;
    }
    var db = SchoolApp.getDb();
    var fs = window.firestore;
    if (!db || !fs) return [];

    hwState.loading = true;
    try {
      var q = (typeof fs.query === 'function' && typeof fs.where === 'function')
        ? fs.query(fs.collection(db, 'tenant_data', schoolId, 'homework'), fs.where('status', '==', 'active'))
        : fs.collection(db, 'tenant_data', schoolId, 'homework');
      var snap = await fs.getDocs(q);
      var rows = [];
      snap.forEach(function(docSnap) {
        var d = docSnap.data() || {};
        if (d.status === 'deleted') return;
        d.id = docSnap.id;
        rows.push(d);
      });
      rows.sort(function(a, b) {
        var da = String(b.assignedDate || '').localeCompare(String(a.assignedDate || ''));
        if (da !== 0) return da;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
      hwState.items = rows;
      hwState.loadedSchoolId = schoolId;
      if (SchoolApp.store) SchoolApp.store.homework = rows;
      return rows;
    } catch (err) {
      console.warn('[Homework] Load failed:', err && err.message);
      return hwState.items || [];
    } finally {
      hwState.loading = false;
    }
  }

  function buildWhatsAppGroupText(schoolName, classLabel, dateStr, items) {
    var lines = [];
    lines.push('*' + (schoolName || 'School') + ' — ' + classLabel + ' Homework (' + formatDDMMYYYY(dateStr) + ')*');
    lines.push('');
    if (!items || items.length === 0) {
      lines.push('No homework assigned for this date.');
    } else {
      items.forEach(function(hw) {
        lines.push('*' + (hw.subjectName || 'Subject') + ':* ' + (hw.title || '') + (hw.description ? ' — ' + hw.description : ''));
        if (hw.dueDate) {
          lines.push('Due: ' + formatDDMMYYYY(hw.dueDate));
        }
        if (Array.isArray(hw.attachments) && hw.attachments.length > 0) {
          lines.push('Attachment in Pitthu Parent Portal');
        }
        lines.push('');
      });
    }
    lines.push('— Sent via Pitthu School ERP');
    return lines.join('\n').trim();
  }

  function getFilteredItems() {
    var todayStr = getLocalDateStr(0);
    var weekMin = getLocalDateStr(-6);
    var twoWeeksMin = getLocalDateStr(-14);

    return (hwState.items || []).filter(function(hw) {
      if (!hw || hw.status === 'deleted') return false;
      var ad = String(hw.assignedDate || '').slice(0, 10);
      if (hwState.range === 'today' && ad !== todayStr) return false;
      if (hwState.range === 'week' && (ad < weekMin || ad > todayStr)) return false;
      if (hwState.range === 'all' && ad < twoWeeksMin) return false;

      if (hwState.filterClass) {
        var ck = normClass(hw.class) + '::' + normSection(hw.section || '');
        if (ck !== hwState.filterClass) return false;
      }
      if (hwState.filterSubject && normSubject(hw.subjectName) !== normSubject(hwState.filterSubject)) {
        return false;
      }
      if (hwState.filterTeacher && String(hw.createdBy || '') !== hwState.filterTeacher) {
        return false;
      }
      return true;
    });
  }

  function renderAttachmentChips(attachments, editable) {
    if (!attachments || attachments.length === 0) return '';
    return '<div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:8px;">' +
      attachments.map(function(att, idx) {
        var icon = (att.type === 'application/pdf') ? 'picture_as_pdf' : 'image';
        var linkOpen = att.url
          ? '<a href="' + escapeHTML(att.url) + '" target="_blank" rel="noopener noreferrer" style="color:var(--accent-secondary); text-decoration:none; font-weight:600;">' + escapeHTML(att.name || 'Attachment') + '</a>'
          : '<span>' + escapeHTML(att.name || 'Attachment') + '</span>';
        var rmBtn = editable
          ? '<button type="button" class="hw-remove-att-btn" data-att-idx="' + idx + '" data-existing="true" style="background:none;border:none;color:var(--danger);cursor:pointer;font-weight:700;margin-left:4px;" title="Remove">×</button>'
          : '';
        return '<span class="badge" style="background:rgba(59,130,246,0.12); border:1px solid rgba(59,130,246,0.25); padding:4px 10px; display:inline-flex; align-items:center; gap:5px; font-size:12px;">' +
          '<span class="material-icons-round" style="font-size:15px;">' + icon + '</span>' +
          linkOpen + rmBtn + '</span>';
      }).join('') +
      '</div>';
  }

  async function render(resetFormDraft) {
    var container = document.getElementById('page-homework');
    if (!container) return;

    // Preserve in-progress form values if a background snapshot or filter change triggers render()
    var preservedDraft = null;
    if (!resetFormDraft) {
      var prevForm = document.getElementById('hw-give-form');
      if (prevForm) {
        var tEl = document.getElementById('hw-title');
        var dEl = document.getElementById('hw-desc');
        var csEl = document.getElementById('hw-class-sec');
        var sbEl = document.getElementById('hw-subject');
        var adEl = document.getElementById('hw-assigned-date');
        var ddEl = document.getElementById('hw-due-date');
        if ((tEl && tEl.value) || (dEl && dEl.value) || (csEl && csEl.value)) {
          preservedDraft = {
            classSec: csEl ? csEl.value : '',
            subject: sbEl ? sbEl.value : '',
            assignedDate: adEl ? adEl.value : '',
            dueDate: ddEl ? ddEl.value : '',
            title: tEl ? tEl.value : '',
            description: dEl ? dEl.value : ''
          };
        }
      }
    }

    if (!SchoolApp.isHomeworkEnabled || !SchoolApp.isHomeworkEnabled()) {
      container.innerHTML = '<div class="card"><div class="card-body"><div class="empty-state"><span class="material-icons-round">lock</span><h3>Homework Disabled</h3><p>This feature is currently disabled for this school.</p></div></div></div>';
      return;
    }

    container.innerHTML = '<div class="card"><div class="card-body" style="text-align:center; padding:40px;"><div class="spinner"></div><p style="margin-top:12px; color:var(--text-secondary);">Loading homework...</p></div></div>';
    await loadHomeworkList(false);

    var isAdminOnly = SchoolApp.isAdmin() && !SchoolApp.isTeacher();
    var isReadOnly = !!SchoolApp.isImpersonating;
    var scope = getTeacherAllowedScope();
    var allCS = getSchoolClassSections();
    var allSubjects = getSchoolSubjects();
    var todayStr = getLocalDateStr(0);
    var tomorrowStr = getLocalDateStr(1);

    var editItem = hwState.editingId ? (hwState.items.find(function(x) { return x.id === hwState.editingId; }) || null) : null;
    var selectedCSKey = (preservedDraft && preservedDraft.classSec && !editItem)
      ? preservedDraft.classSec
      : (editItem
        ? (normClass(editItem.class) + '::' + normSection(editItem.section || ''))
        : ((scope.classSections[0] && scope.classSections[0].key) || ''));

    var subjectChoicesForSelected = [];
    if (scope.isAdmin) {
      subjectChoicesForSelected = allSubjects;
    } else if (scope.subjectsByClassKey && selectedCSKey) {
      subjectChoicesForSelected = scope.subjectsByClassKey.get(selectedCSKey) || [];
    }
    if (!scope.isAdmin && subjectChoicesForSelected.length === 0 && scope.classSections[0]) {
      selectedCSKey = scope.classSections[0].key;
      subjectChoicesForSelected = scope.subjectsByClassKey.get(selectedCSKey) || [];
    }

    var filtered = getFilteredItems();
    var settings = getSchoolSettings();
    var waCfg = settings.whatsappHomework || {};
    var waConfigured = (waCfg.enabled === true && String(waCfg.templateName || '').trim().length > 0);

    var teachersList = (SchoolApp.store && Array.isArray(SchoolApp.store.teachers)) ? SchoolApp.store.teachers : [];

    var html = '';

    // Header actions & summary
    var todayCount = (hwState.items || []).filter(function(x) { return x.assignedDate === todayStr && x.status === 'active'; }).length;
    html += '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:18px;">';
    html += '  <div><h2 style="margin:0; font-size:20px; font-weight:700;">Homework</h2><p style="margin:4px 0 0 0; font-size:13px; color:var(--text-secondary);">Assign subject homework, attach notes/PDFs, and share summaries on WhatsApp &amp; Parent Portal.</p></div>';
    html += '  <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">';
    html += '    <span class="badge badge-purple" style="font-size:12px; padding:6px 12px;">Today: ' + todayCount + '</span>';
    html += '    <button type="button" class="btn btn-secondary btn-sm" id="hw-refresh-btn"><span class="material-icons-round" style="font-size:16px;">refresh</span> Refresh</button>';
    html += '  </div>';
    html += '</div>';

    // Section 1: Give Homework Form (Admin or Teacher with mapping, hidden in read-only impersonation)
    if (!isReadOnly) {
      html += '<div class="card mb-3" id="hw-form-card">';
      html += '  <div class="card-header" style="display:flex; justify-content:space-between; align-items:center;">';
      html += '    <h3><span class="material-icons-round">edit_note</span> ' + (editItem ? 'Edit Homework' : 'Give Homework') + '</h3>';
      if (editItem) {
        html += '    <button type="button" class="btn btn-secondary btn-sm" id="hw-cancel-edit-btn">Cancel Edit</button>';
      }
      html += '  </div>';
      html += '  <div class="card-body">';

      if (!scope.isAdmin && scope.classSections.length === 0) {
        html += '    <div class="empty-state" style="padding:20px;"><span class="material-icons-round">info</span><h4>No Class or Subject Mapped</h4><p>Ask your school admin to assign classes and subjects to your teacher profile.</p></div>';
      } else {
        html += '    <form id="hw-give-form" class="form-grid" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:14px;">';

        // Class-Section
        html += '      <div class="form-group"><label class="form-label">Class &amp; Section *</label><select class="form-select" id="hw-class-sec"' + (editItem ? ' disabled' : '') + ' required>';
        scope.classSections.forEach(function(cs) {
          html += '        <option value="' + escapeHTML(cs.key) + '"' + (cs.key === selectedCSKey ? ' selected' : '') + '>' + escapeHTML(formatClassSecLabel(cs.class, cs.section)) + '</option>';
        });
        html += '      </select></div>';

        // Subject
        html += '      <div class="form-group"><label class="form-label">Subject *</label><select class="form-select" id="hw-subject"' + (editItem ? ' disabled' : '') + ' required>';
        subjectChoicesForSelected.forEach(function(sub) {
          var draftSub = (preservedDraft && !editItem) ? preservedDraft.subject : '';
          var isSel = (editItem && normSubject(editItem.subjectName) === normSubject(sub)) || (draftSub && normSubject(draftSub) === normSubject(sub));
          html += '        <option value="' + escapeHTML(sub) + '"' + (isSel ? ' selected' : '') + '>' + escapeHTML(sub) + '</option>';
        });
        html += '      </select></div>';

        // Assigned Date
        html += '      <div class="form-group"><label class="form-label">Assigned Date *</label><input type="date" class="form-input" id="hw-assigned-date" value="' + escapeHTML((editItem && editItem.assignedDate) || (preservedDraft && preservedDraft.assignedDate) || todayStr) + '" required></div>';

        // Due Date (default tomorrow)
        html += '      <div class="form-group"><label class="form-label">Due Date *</label><input type="date" class="form-input" id="hw-due-date" value="' + escapeHTML((editItem && editItem.dueDate) || (preservedDraft && preservedDraft.dueDate) || tomorrowStr) + '" required></div>';

        // Title
        html += '      <div class="form-group" style="grid-column:1 / -1;"><label class="form-label">Homework Title *</label><input type="text" class="form-input" id="hw-title" maxlength="160" placeholder="e.g. Ex 4.2 Fractions Questions 1 to 5" value="' + escapeHTML((editItem && editItem.title) || (preservedDraft && preservedDraft.title) || '') + '" required></div>';

        // Description (max 2000 chars)
        var descVal = (editItem && editItem.description) || (preservedDraft && preservedDraft.description) || '';
        html += '      <div class="form-group" style="grid-column:1 / -1;"><div style="display:flex; justify-content:space-between;"><label class="form-label">Instructions / Description</label><span id="hw-desc-count" style="font-size:12px; color:var(--text-muted);">' + descVal.length + ' / 2000</span></div><textarea class="form-textarea" id="hw-desc" rows="3" maxlength="2000" placeholder="Enter page numbers, questions, or study instructions...">' + escapeHTML(descVal) + '</textarea></div>';

        // Attachments (JPG/PNG/PDF, max 2 MB each, max 3 files)
        html += '      <div class="form-group" style="grid-column:1 / -1;">';
        html += '        <label class="form-label">Attachments (Optional — JPG, PNG or PDF, max 2 MB each, up to 3 files)</label>';
        html += '        <input type="file" id="hw-files-input" class="form-input" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" multiple>';
        html += '        <div id="hw-attachments-preview" style="display:flex; flex-wrap:wrap; gap:8px; margin-top:8px;"></div>';
        html += '      </div>';

        html += '      <div style="grid-column:1 / -1; display:flex; justify-content:flex-end; gap:10px;">';
        html += '        <button type="submit" class="btn btn-primary" id="hw-submit-btn"><span class="material-icons-round">send</span> ' + (editItem ? 'Update Homework' : 'Post Homework') + '</button>';
        html += '      </div>';
        html += '    </form>';
      }
      html += '  </div>';
      html += '</div>';
    }

    // Section 2: WhatsApp Group Copy & Admin Daily WhatsApp Summary
    var waDefaultClassKey = hwState.filterClass || (allCS[0] && allCS[0].key) || '';
    html += '<div class="card mb-3" id="hw-whatsapp-card">';
    html += '  <div class="card-header"><h3><span class="material-icons-round">chat</span> WhatsApp Share &amp; Daily Summary</h3></div>';
    html += '  <div class="card-body">';
    html += '    <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end;">';
    html += '      <div class="form-group" style="margin:0; min-width:160px;"><label class="form-label">Class &amp; Section</label><select class="form-select" id="hw-wa-copy-class">';
    allCS.forEach(function(cs) {
      html += '        <option value="' + escapeHTML(cs.key) + '"' + (cs.key === waDefaultClassKey ? ' selected' : '') + '>' + escapeHTML(formatClassSecLabel(cs.class, cs.section)) + '</option>';
    });
    html += '      </select></div>';
    html += '      <div class="form-group" style="margin:0;"><label class="form-label">Date</label><input type="date" class="form-input" id="hw-wa-copy-date" value="' + todayStr + '"></div>';
    html += '      <button type="button" class="btn btn-secondary" id="hw-btn-copy-whatsapp"><span class="material-icons-round" style="font-size:16px;">content_copy</span> Copy for WhatsApp group</button>';
    if (isAdminOnly && !isReadOnly) {
      html += '    <div style="margin-left:auto; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">';
      if (waConfigured) {
        html += '      <button type="button" class="btn btn-primary btn-sm" id="hw-btn-send-wa-daily"><span class="material-icons-round" style="font-size:16px;">send</span> Send today\'s homework on WhatsApp</button>';
      } else {
        html += '      <span class="badge badge-warning" id="hw-wa-not-configured" style="font-size:12px; padding:6px 10px;">WhatsApp not configured</span>';
      }
      html += '    </div>';
    }
    html += '    </div>';
    html += '    <div id="hw-wa-preview-wrap" style="margin-top:12px;' + (hwState.whatsappPreview ? '' : ' display:none;') + '">';
    html += '      <textarea id="hw-wa-preview-box" class="form-textarea" rows="5" readonly style="font-family:monospace; font-size:12px;">' + escapeHTML(hwState.whatsappPreview || '') + '</textarea>';
    html += '    </div>';
    html += '  </div>';
    html += '</div>';

    // Section 3: Homework List + Filters
    html += '<div class="card" id="hw-list-card">';
    html += '  <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">';
    html += '    <h3><span class="material-icons-round">menu_book</span> Homework List (' + filtered.length + ')</h3>';
    html += '    <div style="display:flex; gap:6px; flex-wrap:wrap;">';
    html += '      <button type="button" class="btn btn-sm ' + (hwState.range === 'today' ? 'btn-primary' : 'btn-secondary') + ' hw-range-btn" data-range="today">Today</button>';
    html += '      <button type="button" class="btn btn-sm ' + (hwState.range === 'week' ? 'btn-primary' : 'btn-secondary') + ' hw-range-btn" data-range="week">This Week</button>';
    html += '      <button type="button" class="btn btn-sm ' + (hwState.range === 'all' ? 'btn-primary' : 'btn-secondary') + ' hw-range-btn" data-range="all">Last 14 Days</button>';
    html += '    </div>';
    html += '  </div>';
    html += '  <div class="card-body">';

    // Dropdown filters
    html += '    <div style="display:flex; flex-wrap:wrap; gap:10px; margin-bottom:16px;">';
    html += '      <select class="form-select" id="hw-filter-class" style="max-width:200px;"><option value="">All Classes</option>';
    (scope.isAdmin ? allCS : scope.classSections).forEach(function(cs) {
      html += '        <option value="' + escapeHTML(cs.key) + '"' + (hwState.filterClass === cs.key ? ' selected' : '') + '>' + escapeHTML(formatClassSecLabel(cs.class, cs.section)) + '</option>';
    });
    html += '      </select>';

    html += '      <select class="form-select" id="hw-filter-subject" style="max-width:200px;"><option value="">All Subjects</option>';
    allSubjects.forEach(function(sub) {
      html += '        <option value="' + escapeHTML(sub) + '"' + (normSubject(hwState.filterSubject) === normSubject(sub) ? ' selected' : '') + '>' + escapeHTML(sub) + '</option>';
    });
    html += '      </select>';

    if (isAdminOnly) {
      html += '    <select class="form-select" id="hw-filter-teacher" style="max-width:220px;"><option value="">All Teachers / Admin</option><option value="admin"' + (hwState.filterTeacher === 'admin' ? ' selected' : '') + '>School Admin</option>';
      teachersList.forEach(function(t) {
        if (!t || !t.id) return;
        var tName = ((t.firstName || '') + ' ' + (t.lastName || '')).trim() || t.email || t.id;
        html += '      <option value="' + escapeHTML(t.id) + '"' + (hwState.filterTeacher === t.id ? ' selected' : '') + '>' + escapeHTML(tName) + '</option>';
      });
      html += '    </select>';
    }
    html += '    </div>';

    if (filtered.length === 0) {
      html += '    <div class="empty-state" style="padding:30px;"><span class="material-icons-round" style="font-size:40px; opacity:0.35;">menu_book</span><h4>No Homework Found</h4><p>No active homework matches the current filters.</p></div>';
    } else {
      html += '    <div style="display:flex; flex-direction:column; gap:12px;">';
      filtered.forEach(function(hw) {
        var allowEdit = canModifyHomework(hw);
        var dueBadgeColor = (hw.dueDate && hw.dueDate < todayStr) ? 'badge-danger' : ((hw.dueDate === todayStr) ? 'badge-warning' : 'badge-success');
        html += '      <div class="card" style="padding:16px; border:1px solid var(--border-color); background:var(--bg-secondary);">';
        html += '        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">';
        html += '          <div>';
        html += '            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">';
        html += '              <span class="badge badge-purple">' + escapeHTML(formatClassSecLabel(hw.class, hw.section)) + '</span>';
        html += '              <span class="badge badge-info" style="background:rgba(59,130,246,0.16); color:#60a5fa;">' + escapeHTML(hw.subjectName || 'Subject') + '</span>';
        html += '              <span class="badge ' + dueBadgeColor + '">Due: ' + escapeHTML(formatDDMMYYYY(hw.dueDate)) + '</span>';
        html += '            </div>';
        html += '            <h4 style="margin:0 0 4px 0; font-size:15px; font-weight:700;">' + escapeHTML(hw.title || '') + '</h4>';
        html += '          </div>';
        if (allowEdit) {
          html += '        <div style="display:flex; gap:6px;">';
          html += '          <button type="button" class="btn btn-secondary btn-sm hw-edit-btn" data-id="' + escapeHTML(hw.id) + '" title="Edit"><span class="material-icons-round" style="font-size:15px;">edit</span> Edit</button>';
          html += '          <button type="button" class="btn btn-danger btn-sm hw-delete-btn" data-id="' + escapeHTML(hw.id) + '" title="Delete"><span class="material-icons-round" style="font-size:15px;">delete</span> Delete</button>';
          html += '        </div>';
        }
        html += '        </div>';
        if (hw.description) {
          html += '      <p style="margin:6px 0 0 0; font-size:13px; color:var(--text-secondary); white-space:pre-wrap; line-height:1.5;">' + escapeHTML(hw.description) + '</p>';
        }
        html += renderAttachmentChips(hw.attachments, false);
        html += '        <div style="margin-top:10px; font-size:11px; color:var(--text-muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">';
        html += '          <span>Assigned: ' + escapeHTML(formatDDMMYYYY(hw.assignedDate)) + '</span>';
        html += '          <span>By: ' + escapeHTML(hw.createdByName || hw.createdBy || 'Staff') + '</span>';
        html += '        </div>';
        html += '      </div>';
      });
      html += '    </div>';
    }
    html += '  </div>';
    html += '</div>';

    container.innerHTML = html;
    attachEventListeners(scope);
    renderAttachmentPreviewList();
  }

  function renderAttachmentPreviewList() {
    var box = document.getElementById('hw-attachments-preview');
    if (!box) return;
    var chips = [];
    (hwState.existingAttachments || []).forEach(function(att, idx) {
      chips.push(
        '<span class="badge" style="background:rgba(16,185,129,0.12); padding:4px 10px; display:inline-flex; align-items:center; gap:6px;">' +
        escapeHTML(att.name || 'File') +
        ' <button type="button" class="hw-rm-existing" data-idx="' + idx + '" style="background:none;border:none;color:var(--danger);cursor:pointer;font-weight:700;">×</button></span>'
      );
    });
    (hwState.pendingFiles || []).forEach(function(file, idx) {
      chips.push(
        '<span class="badge" style="background:rgba(59,130,246,0.12); padding:4px 10px; display:inline-flex; align-items:center; gap:6px;">' +
        escapeHTML(file.name) + ' (' + Math.max(1, Math.round(file.size / 1024)) + ' KB)' +
        ' <button type="button" class="hw-rm-pending" data-idx="' + idx + '" style="background:none;border:none;color:var(--danger);cursor:pointer;font-weight:700;">×</button></span>'
      );
    });
    box.innerHTML = chips.join('');

    box.querySelectorAll('.hw-rm-existing').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var i = parseInt(this.getAttribute('data-idx'), 10);
        hwState.existingAttachments.splice(i, 1);
        renderAttachmentPreviewList();
      });
    });
    box.querySelectorAll('.hw-rm-pending').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var i = parseInt(this.getAttribute('data-idx'), 10);
        hwState.pendingFiles.splice(i, 1);
        renderAttachmentPreviewList();
      });
    });
  }

  function attachEventListeners(scope) {
    var refreshBtn = document.getElementById('hw-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async function() {
        await loadHomeworkList(true);
        render();
      });
    }

    var csSelect = document.getElementById('hw-class-sec');
    var subSelect = document.getElementById('hw-subject');
    if (csSelect && subSelect && !scope.isAdmin) {
      csSelect.addEventListener('change', function() {
        var subs = (scope.subjectsByClassKey && scope.subjectsByClassKey.get(this.value)) || [];
        subSelect.innerHTML = subs.map(function(s) {
          return '<option value="' + escapeHTML(s) + '">' + escapeHTML(s) + '</option>';
        }).join('');
      });
    }

    var descEl = document.getElementById('hw-desc');
    var descCount = document.getElementById('hw-desc-count');
    if (descEl && descCount) {
      descEl.addEventListener('input', function() {
        descCount.textContent = String(this.value.length) + ' / 2000';
      });
    }

    var filesInput = document.getElementById('hw-files-input');
    if (filesInput) {
      filesInput.addEventListener('change', function() {
        var files = Array.from(this.files || []);
        var maxFiles = 3;
        var currentTotal = (hwState.existingAttachments || []).length + (hwState.pendingFiles || []).length;
        for (var i = 0; i < files.length; i++) {
          var f = files[i];
          if (currentTotal >= maxFiles) {
            SchoolApp.showToast('Maximum 3 attachments allowed per homework.', 'warning');
            break;
          }
          var lower = String(f.name || '').toLowerCase();
          var isPdf = f.type === 'application/pdf' || lower.endsWith('.pdf');
          var isImg = f.type === 'image/jpeg' || f.type === 'image/jpg' || f.type === 'image/png' || /\.(jpg|jpeg|png)$/.test(lower);
          if (!isPdf && !isImg) {
            SchoolApp.showToast('Only JPG, PNG, and PDF files are allowed: ' + f.name, 'error');
            continue;
          }
          if (isPdf && f.size > 2 * 1024 * 1024) {
            SchoolApp.showToast('PDF file must be under 2 MB: ' + f.name, 'error');
            continue;
          }
          hwState.pendingFiles.push(f);
          currentTotal++;
        }
        this.value = '';
        renderAttachmentPreviewList();
      });
    }

    var cancelEditBtn = document.getElementById('hw-cancel-edit-btn');
    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', function() {
        hwState.editingId = null;
        hwState.pendingFiles = [];
        hwState.existingAttachments = [];
        render(true);
      });
    }

    var form = document.getElementById('hw-give-form');
    if (form) {
      form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          SchoolApp.showToast('No internet — homework changes need a connection. Nothing was saved.', 'warning');
          return;
        }
        var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || '';
        if (!schoolId) return;

        var csKey = document.getElementById('hw-class-sec').value;
        var csObj = scope.classSections.find(function(x) { return x.key === csKey; }) || getSchoolClassSections().find(function(x) { return x.key === csKey; });
        var subjectName = (document.getElementById('hw-subject').value || '').trim();
        var assignedDate = (document.getElementById('hw-assigned-date').value || getLocalDateStr(0)).trim();
        var dueDate = (document.getElementById('hw-due-date').value || getLocalDateStr(1)).trim();
        var title = (document.getElementById('hw-title').value || '').trim();
        var description = (document.getElementById('hw-desc').value || '').trim();

        if (!csObj || !subjectName || !title) {
          SchoolApp.showToast('Please select class, subject, and enter homework title.', 'error');
          return;
        }
        if (description.length > 2000) {
          SchoolApp.showToast('Description must be 2000 characters or less.', 'error');
          return;
        }
        var totalAtts = (hwState.existingAttachments || []).length + (hwState.pendingFiles || []).length;
        if (totalAtts > 3) {
          SchoolApp.showToast('Maximum 3 attachments allowed.', 'error');
          return;
        }

        var btn = document.getElementById('hw-submit-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

        try {
          var isEdit = Boolean(hwState.editingId);
          var hwId = isEdit ? hwState.editingId : ('hw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
          var finalAttachments = (hwState.existingAttachments || []).slice();

          for (var i = 0; i < (hwState.pendingFiles || []).length; i++) {
            var uploaded = await window.StorageUtils.uploadHomeworkAttachment(hwState.pendingFiles[i], schoolId, hwId);
            finalAttachments.push(uploaded);
          }

          var nowIso = new Date().toISOString();
          var cu = SchoolApp.currentUser || {};
          var createdById = SchoolApp.isTeacher() ? (cu.id || 'teacher') : 'admin';
          var createdByName = SchoolApp.isTeacher()
            ? (((cu.firstName || '') + ' ' + (cu.lastName || '')).trim() || cu.email || 'Teacher')
            : 'School Admin';

          var existingObj = isEdit ? (hwState.items.find(function(x) { return x.id === hwId; }) || {}) : {};

          var payload = {
            class: isEdit ? existingObj.class : csObj.class,
            section: isEdit ? (existingObj.section || '') : (csObj.section || ''),
            subjectId: normSubject(isEdit ? existingObj.subjectName : subjectName).replace(/[^a-z0-9]/g, '_'),
            subjectName: isEdit ? existingObj.subjectName : subjectName,
            title: title,
            description: description,
            assignedDate: assignedDate,
            dueDate: dueDate,
            attachments: finalAttachments,
            createdBy: isEdit ? (existingObj.createdBy || createdById) : createdById,
            createdByRole: isEdit ? (existingObj.createdByRole || (SchoolApp.isTeacher() ? 'teacher' : 'admin')) : (SchoolApp.isTeacher() ? 'teacher' : 'admin'),
            createdByName: isEdit ? (existingObj.createdByName || createdByName) : createdByName,
            createdAt: isEdit ? (existingObj.createdAt || nowIso) : nowIso,
            updatedAt: nowIso,
            status: 'active'
          };

          var db = SchoolApp.getDb();
          var fs = window.firestore;
          var hwRef = fs.doc(db, 'tenant_data', schoolId, 'homework', hwId);
          if (isEdit) {
            await fs.updateDoc(hwRef, payload);
          } else {
            await fs.setDoc(hwRef, payload);
          }

          // Update lightweight per-class latest marker for Parent Portal badge (no per-parent fan-out)
          try {
            var markerKey = (normClass(payload.class) + '__' + normSection(payload.section || '')).replace(/[^a-z0-9_-]/g, '_');
            var markerRef = fs.doc(db, 'tenant_data', schoolId, 'homework_markers', markerKey);
            await fs.setDoc(markerRef, {
              class: payload.class,
              section: payload.section || '',
              subjectName: payload.subjectName,
              latestPostedAt: nowIso,
              latestAssignedDate: payload.assignedDate,
              latestTitle: payload.title
            }, { merge: true });
          } catch (_) {}

          hwState.editingId = null;
          hwState.pendingFiles = [];
          hwState.existingAttachments = [];
          await loadHomeworkList(true);
          SchoolApp.showToast(isEdit ? 'Homework updated.' : 'Homework posted.', 'success');
          render(true);
        } catch (err) {
          console.error('[Homework] Save failed:', err);
          SchoolApp.showToast('Failed to save homework: ' + (err && err.message || 'error'), 'error');
          if (btn) { btn.disabled = false; btn.innerHTML = '<span class="material-icons-round">send</span> Post Homework'; }
        }
      });
    }

    document.querySelectorAll('.hw-range-btn').forEach(function(b) {
      b.addEventListener('click', function() {
        hwState.range = this.getAttribute('data-range') || 'today';
        render();
      });
    });

    var fClass = document.getElementById('hw-filter-class');
    if (fClass) fClass.addEventListener('change', function() { hwState.filterClass = this.value; render(); });
    var fSub = document.getElementById('hw-filter-subject');
    if (fSub) fSub.addEventListener('change', function() { hwState.filterSubject = this.value; render(); });
    var fTch = document.getElementById('hw-filter-teacher');
    if (fTch) fTch.addEventListener('change', function() { hwState.filterTeacher = this.value; render(); });

    document.querySelectorAll('.hw-edit-btn').forEach(function(b) {
      b.addEventListener('click', function() {
        var id = this.getAttribute('data-id');
        var item = hwState.items.find(function(x) { return x.id === id; });
        if (!item) return;
        hwState.editingId = id;
        hwState.pendingFiles = [];
        hwState.existingAttachments = Array.isArray(item.attachments) ? item.attachments.slice() : [];
        render(true);
        var card = document.getElementById('hw-form-card');
        if (card) card.scrollIntoView({ behavior: 'smooth' });
      });
    });

    document.querySelectorAll('.hw-delete-btn').forEach(function(b) {
      b.addEventListener('click', function() {
        var id = this.getAttribute('data-id');
        var item = hwState.items.find(function(x) { return x.id === id; });
        if (!item) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          SchoolApp.showToast('No internet — homework changes need a connection. Nothing was saved.', 'warning');
          return;
        }
        SchoolApp.showConfirm('Delete homework "' + item.title + '"? Parents will no longer see it.', async function() {
          try {
            var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || '';
            var db = SchoolApp.getDb();
            var fs = window.firestore;
            var hwRef = fs.doc(db, 'tenant_data', schoolId, 'homework', id);
            await fs.updateDoc(hwRef, { status: 'deleted', updatedAt: new Date().toISOString() });
            await loadHomeworkList(true);
            SchoolApp.showToast('Homework deleted.', 'success');
            render();
          } catch (err) {
            SchoolApp.showToast('Failed to delete homework: ' + (err && err.message || 'error'), 'error');
          }
        });
      });
    });

    var waCopyBtn = document.getElementById('hw-btn-copy-whatsapp');
    if (waCopyBtn) {
      waCopyBtn.addEventListener('click', async function() {
        var clsKey = document.getElementById('hw-wa-copy-class').value;
        var dateVal = (document.getElementById('hw-wa-copy-date').value || getLocalDateStr(0)).slice(0, 10);
        var csObj = getSchoolClassSections().find(function(x) { return x.key === clsKey; });
        var clsLabel = csObj ? formatClassSecLabel(csObj.class, csObj.section) : clsKey;
        var matched = (hwState.items || []).filter(function(hw) {
          return hw.status === 'active'
            && String(hw.assignedDate || '').slice(0, 10) === dateVal
            && (normClass(hw.class) + '::' + normSection(hw.section || '')) === clsKey;
        });
        var schoolName = (typeof SchoolApp.getSchoolName === 'function') ? SchoolApp.getSchoolName() : (getSchoolSettings().schoolName || 'School');
        var text = buildWhatsAppGroupText(schoolName, clsLabel, dateVal, matched);
        hwState.whatsappPreview = text;
        var wrap = document.getElementById('hw-wa-preview-wrap');
        var box = document.getElementById('hw-wa-preview-box');
        if (wrap) wrap.style.display = 'block';
        if (box) {
          box.value = text;
          box.focus();
          box.select();
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          } else if (document.execCommand) {
            document.execCommand('copy');
          }
          SchoolApp.showToast('WhatsApp message copied!', 'success');
        } catch (_) {
          SchoolApp.showToast('Preview ready — copy the selected text.', 'info');
        }
      });
    }

    var waDailyBtn = document.getElementById('hw-btn-send-wa-daily');
    if (waDailyBtn) {
      waDailyBtn.addEventListener('click', function() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          SchoolApp.showToast('No internet — cannot send WhatsApp summary while offline.', 'warning');
          return;
        }
        SchoolApp.showConfirm('Send today\'s homework summary on WhatsApp to parents of classes with homework posted today (one message per parent phone)?', async function() {
          try {
            var token = await SchoolApp.getFreshAuthToken();
            var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || '';
            var resp = await fetch('/api/send-whatsapp', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
              body: JSON.stringify({ action: 'homework-daily', schoolId: schoolId })
            });
            var data = await resp.json().catch(function() { return {}; });
            if (!resp.ok) throw new Error(data.error || 'Dispatch failed');
            if (data.configured === false) {
              SchoolApp.showToast('WhatsApp not configured on server or school settings.', 'warning');
              return;
            }
            SchoolApp.showToast('WhatsApp dispatch complete: ' + (data.sent || 0) + ' sent, ' + (data.failed || 0) + ' failed.', 'success');
          } catch (err) {
            SchoolApp.showToast('WhatsApp error: ' + (err && err.message || 'error'), 'error');
          }
        });
      });
    }
  }

  var api = {
    render: render,
    loadHomeworkList: loadHomeworkList,
    buildWhatsAppGroupText: buildWhatsAppGroupText,
    getTeacherAllowedScope: getTeacherAllowedScope,
    cleanup: function() {
      hwState.editingId = null;
      hwState.pendingFiles = [];
      hwState.existingAttachments = [];
    }
  };

  window.HomeworkModule = api;
  if (typeof window.SchoolApp !== 'undefined' && typeof SchoolApp.registerModule === 'function') {
    SchoolApp.registerModule('homework', api);
  }
})();
