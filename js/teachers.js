'use strict';

/* ============================================================
   Shishu Vikash Mandir - Teacher Management Module
   ============================================================ */

(function() {

  var state = {
    searchQuery: '',
    subjectFilter: 'all',
    statusFilter: 'all'
  };

  function getFilteredTeachers() {
    var teachers = SchoolApp.store.teachers || [];

    if (state.subjectFilter !== 'all') {
      teachers = teachers.filter(function(t) {
        if (!t.subject) return false;
        var subjectsList = t.subject.split(',').map(function(s) { return s.trim().toLowerCase(); });
        return subjectsList.indexOf(state.subjectFilter.toLowerCase()) !== -1;
      });
    }
    if (state.statusFilter !== 'all') {
      teachers = teachers.filter(function(t) { return t.status === state.statusFilter; });
    }
    if (state.searchQuery) {
      var q = state.searchQuery.toLowerCase();
      teachers = teachers.filter(function(t) {
        return (t.firstName + ' ' + t.lastName).toLowerCase().indexOf(q) !== -1 ||
               t.email.toLowerCase().indexOf(q) !== -1 ||
               t.subject.toLowerCase().indexOf(q) !== -1;
      });
    }

    return teachers;
  }

  function getSubjects(teacher) {
    var settings = SchoolApp.store.settings || {};
    var base = settings.subjects || ['Hindi', 'English', 'Mathematics', 'Science', 'Social Studies', 'Computer Science', 'Sanskrit', 'Art'];
    var subjectSet = new Set(base);
    if (teacher) {
      if (typeof teacher.subject === 'string') {
        teacher.subject.split(',').forEach(function(s) { if (s.trim()) subjectSet.add(s.trim()); });
      } else if (Array.isArray(teacher.subject)) {
        teacher.subject.forEach(function(s) { if (s && s.trim()) subjectSet.add(s.trim()); });
      }
      if (Array.isArray(teacher.subjectTeacherOf)) {
        teacher.subjectTeacherOf.forEach(function(st) { if (st && st.subject && st.subject.trim()) subjectSet.add(st.subject.trim()); });
      }
    }
    return Array.from(subjectSet);
  }

  function render() {
    var container = document.getElementById('page-teachers');
    if (!container) return;

    if (!window.assertSchoolIsolation(SchoolApp.store.teachers, SchoolApp.store.currentSchoolId)) {
      console.error("[SECURITY] Data isolation breach detected in Teachers Tab!");
      SchoolApp.showToast("Security error. Please logout and login again.", "error");
      SchoolApp.logout();
      return;
    }

    var isAdmin = SchoolApp.isAdmin();
    var isImpersonating = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true');

    // Check if the shell layout is already rendered for the current user role
    var dataContainer = document.getElementById('teachers-data-container');
    var currentRenderedRole = container.getAttribute('data-rendered-role');
    var userRole = isAdmin ? (isImpersonating ? 'admin-ro' : 'admin') : 'teacher';

    if (!dataContainer || currentRenderedRole !== userRole) {
      container.setAttribute('data-rendered-role', userRole);
      var shellHtml = '';

      // Page Header
      shellHtml += '<div class="page-header">';
      var totalCount = (SchoolApp.store.teachers || []).length;
      shellHtml += '<h2><span class="material-icons-round">person</span> Teacher Management <span class="badge badge-purple" id="teachers-total-badge">' + totalCount + '</span></h2>';
      shellHtml += '<div class="header-actions">';
      shellHtml += '<button class="btn btn-secondary btn-sm" id="teacher-export-btn"><span class="material-icons-round">download</span> Export</button>';
      var canAdd = isAdmin && !isImpersonating && SchoolApp.checkFeatureAccess('teachers');
      if (canAdd) {
        shellHtml += '<button class="btn btn-secondary btn-sm" id="teacher-import-btn"><span class="material-icons-round">upload_file</span> Import from Excel</button>';
        shellHtml += '<button class="btn btn-primary" id="teacher-add-btn"><span class="material-icons-round">add</span> Add Teacher</button>';
      }
      shellHtml += '</div></div>';

      // Toolbar
      shellHtml += '<div class="toolbar">';
      shellHtml += '<div class="search-wrapper"><span class="material-icons-round">search</span><input type="text" id="teacher-search" placeholder="Search teachers..." value="' + (state.searchQuery || '') + '"></div>';
      shellHtml += '<div class="filter-group">';
      shellHtml += '<select class="form-select" id="teacher-subject-filter"><option value="all">All Subjects</option>';
      getSubjects().forEach(function(s) { shellHtml += '<option value="' + s + '"' + (state.subjectFilter === s ? ' selected' : '') + '>' + s + '</option>'; });
      shellHtml += '</select>';
      shellHtml += '<select class="form-select" id="teacher-status-filter"><option value="all">All Status</option><option value="Active"' + (state.statusFilter === 'Active' ? ' selected' : '') + '>Active</option><option value="Inactive"' + (state.statusFilter === 'Inactive' ? ' selected' : '') + '>Inactive</option></select>';
      shellHtml += '</div></div>';

      // Dynamic Data container
      shellHtml += '<div id="teachers-data-container"></div>';

      container.innerHTML = shellHtml;
      attachStaticEvents();
      dataContainer = document.getElementById('teachers-data-container');
    }

    // Keep search and filter controls in sync with state without full re-render
    var searchInput = document.getElementById('teacher-search');
    if (searchInput && searchInput.value !== state.searchQuery) {
      searchInput.value = state.searchQuery;
    }
    var subjectFilter = document.getElementById('teacher-subject-filter');
    if (subjectFilter && subjectFilter.value !== state.subjectFilter) {
      subjectFilter.value = state.subjectFilter;
    }
    var statusFilter = document.getElementById('teacher-status-filter');
    if (statusFilter && statusFilter.value !== state.statusFilter) {
      statusFilter.value = state.statusFilter;
    }

    // Update total badge count
    var totalBadge = document.getElementById('teachers-total-badge');
    if (totalBadge) {
      totalBadge.textContent = (SchoolApp.store.teachers || []).length;
    }

    var teachers = getFilteredTeachers();

    // Teacher Cards Grid dynamic render
    var html = '';
    if (teachers.length > 0) {
      html += '<div class="teachers-grid">';
      teachers.forEach(function(t) {
        var initials = SchoolApp.getInitials(t.firstName, t.lastName);
        var color = SchoolApp.getAvatarColor(t.firstName + t.lastName);

        html += '<div class="teacher-card">';
        html += '<div class="teacher-card-header">';
        html += '<div class="avatar avatar-lg" data-color="' + color + '">' + initials + '</div>';
        html += '<div class="teacher-card-info"><div class="teacher-card-name">' + t.firstName + ' ' + t.lastName + '</div>';
        html += '<div class="teacher-card-subject">' + t.subject + '</div></div></div>';

        html += '<div class="teacher-card-detail"><span class="material-icons-round">vpn_key</span><strong>Login ID:</strong> ' + t.email + '</div>';
        html += '<div class="teacher-card-detail"><span class="material-icons-round">phone</span>' + t.phone + '</div>';
        html += '<div class="teacher-card-detail"><span class="material-icons-round">school</span>' + t.qualification + '</div>';

        html += '<div class="teacher-card-classes">';
        if (t.classTeacherOf && t.classTeacherOf.length > 0) {
          t.classTeacherOf.forEach(function(ct) {
            var ctCls = window.formatClassLabel ? window.formatClassLabel(ct.class) : ((ct.class && ct.class.startsWith('Class ')) ? ct.class : ('Class ' + (ct.class || '')));
            html += '<span class="badge" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.3); font-size: 11px; font-weight: 600;" title="Class Teacher"><span class="material-icons-round" style="font-size: 11px; vertical-align: middle;">stars</span> ' + ctCls + '-' + ct.section + ' (CT)</span>';
          });
        }
        (t.assignedClasses || []).forEach(function(c) {
          var clsStr = window.formatClassLabel ? window.formatClassLabel(c.class) : ((c.class && c.class.startsWith('Class ')) ? c.class : ('Class ' + (c.class || '')));
          html += '<span class="badge badge-info">' + clsStr + '-' + c.section + '</span>';
        });
        html += '</div>';

        html += '<div class="teacher-card-footer">';
        html += '<div class="status-indicator"><span class="status-dot ' + (t.status === 'Active' ? 'active' : 'inactive') + '"></span>' + t.status + '</div>';
        html += '<div class="table-actions">';
        html += '<button class="btn-icon teacher-view-btn" data-id="' + t.id + '" title="View"><span class="material-icons-round">visibility</span></button>';
        var canEdit = isAdmin && SchoolApp.checkFeatureAccess('teachers');
        if (canEdit) {
          html += '<button class="btn-icon teacher-edit-btn" data-id="' + t.id + '" title="Edit"><span class="material-icons-round">edit</span></button>';
          html += '<button class="btn-icon teacher-delete-btn" data-id="' + t.id + '" title="Delete"><span class="material-icons-round">delete</span></button>';
        }
        html += '</div></div>';

        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">person_off</span><h3>No Teachers Found</h3><p>No teachers match your current filters.</p></div>';
    }

    dataContainer.innerHTML = html;
    attachDynamicEvents();
  }

  function attachStaticEvents() {
    var searchInput = document.getElementById('teacher-search');
    if (searchInput) searchInput.addEventListener('input', function() { state.searchQuery = this.value; render(); });

    var subjectFilter = document.getElementById('teacher-subject-filter');
    if (subjectFilter) subjectFilter.addEventListener('change', function() { state.subjectFilter = this.value; render(); });

    var statusFilter = document.getElementById('teacher-status-filter');
    if (statusFilter) statusFilter.addEventListener('change', function() { state.statusFilter = this.value; render(); });

    var addBtn = document.getElementById('teacher-add-btn');
    if (addBtn) addBtn.addEventListener('click', function() { showTeacherForm(null); });

    var exportBtn = document.getElementById('teacher-export-btn');
    if (exportBtn) exportBtn.addEventListener('click', function() { exportTeachers(); });

    var importBtn = document.getElementById('teacher-import-btn');
    if (importBtn) importBtn.addEventListener('click', function() { openTeacherImportModal(); });
  }

  function attachDynamicEvents() {
    document.querySelectorAll('.teacher-view-btn').forEach(function(btn) {
      btn.addEventListener('click', function() { viewTeacher(this.getAttribute('data-id')); });
    });

    document.querySelectorAll('.teacher-edit-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var teacher = SchoolApp.store.teachers.find(function(t) { return t.id === btn.getAttribute('data-id'); });
        showTeacherForm(teacher);
      });
    });

    document.querySelectorAll('.teacher-delete-btn').forEach(function(btn) {
      btn.addEventListener('click', function() { deleteTeacher(this.getAttribute('data-id')); });
    });
  }

  function updateClassSubjectMappingUI(existingTeacher) {
    var containerSection = document.getElementById('class-subject-mapping-section');
    var container = document.getElementById('class-subject-mapping-container');
    if (!containerSection || !container) return;

    var checkedCbs = document.querySelectorAll('.class-assign-cb:checked');
    if (checkedCbs.length === 0) {
      containerSection.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    containerSection.style.display = 'block';

    var selectedGlobalSubjects = [];
    document.querySelectorAll('.subject-cb:checked').forEach(function(cb) {
      selectedGlobalSubjects.push(cb.value);
    });

    if (selectedGlobalSubjects.length === 0) {
      container.innerHTML = '<div style="color: var(--text-muted); font-size: 13px; padding: 8px 0;">Please select at least one Subject above.</div>';
      return;
    }

    var html = '';
    checkedCbs.forEach(function(cb) {
      var c = cb.getAttribute('data-class');
      var s = cb.getAttribute('data-section');
      var classSectionStr = c + '-' + s;

      var isCT = false;
      if (existingTeacher && existingTeacher.classTeacherOf) {
        if (Array.isArray(existingTeacher.classTeacherOf)) {
          isCT = existingTeacher.classTeacherOf.some(function(item) {
            return String(item.class).toLowerCase().trim() === String(c).toLowerCase().trim() &&
                   String(item.section).toLowerCase().trim() === String(s).toLowerCase().trim();
          });
        } else if (typeof existingTeacher.classTeacherOf === 'string') {
          var str = existingTeacher.classTeacherOf.toLowerCase().replace('class', '').trim();
          isCT = str.includes(String(c).toLowerCase().trim() + '-' + String(s).toLowerCase().trim()) ||
                 str.includes(String(c).toLowerCase().trim());
        }
      }

      var existingCTInput = document.querySelector('input[name="ct-' + classSectionStr + '"]');
      if (existingCTInput) {
        isCT = existingCTInput.checked;
      }

      html += '<div class="mapping-row" style="background: rgba(255,255,255,0.03); border: 1px solid var(--border-light); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px;">';
      html += '  <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 6px;">';
      html += '    <strong style="color: var(--text-primary); font-size: 14px;">Class ' + classSectionStr + '</strong>';
      html += '    <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; color: var(--accent-secondary); font-weight: 600;">';
      html += '      <input type="checkbox" name="ct-' + classSectionStr + '" value="1"' + (isCT ? ' checked' : '') + ' style="width: 14px; height: 14px;"> Is Class Teacher';
      html += '    </label>';
      html += '  </div>';
      
      html += '  <div style="display: flex; flex-direction: column; gap: 4px;">';
      html += '    <span style="font-size: 11px; color: var(--text-muted); font-weight: 600; text-transform: uppercase;">Subjects taught in Class ' + classSectionStr + ' *</span>';
      html += '    <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px;">';
      
      selectedGlobalSubjects.forEach(function(sub) {
        var isSubAssigned = false;
        if (existingTeacher && existingTeacher.subjectTeacherOf && Array.isArray(existingTeacher.subjectTeacherOf)) {
          isSubAssigned = existingTeacher.subjectTeacherOf.some(function(item) {
            return String(item.class).toLowerCase().trim() === String(c).toLowerCase().trim() &&
                   String(item.section).toLowerCase().trim() === String(s).toLowerCase().trim() &&
                   String(item.subject).toLowerCase().trim() === String(sub).toLowerCase().trim();
          });
        }

        var existingSubInput = document.querySelector('input[name="sub-' + classSectionStr + '"][value="' + sub + '"]');
        if (existingSubInput) {
          isSubAssigned = existingSubInput.checked;
        } else if (!existingTeacher) {
          if (selectedGlobalSubjects.length === 1) {
            isSubAssigned = true;
          }
        }

        html += '      <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; background: rgba(255,255,255,0.05); padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border-light);">';
        html += '        <input type="checkbox" name="sub-' + classSectionStr + '" value="' + sub + '"' + (isSubAssigned ? ' checked' : '') + ' style="width: 14px; height: 14px;"> ' + sub;
        html += '      </label>';
      });

      html += '    </div>';
      html += '    <span class="form-error" id="sub-error-' + classSectionStr + '" style="display: none; font-size: 11px; margin-top: 4px; color: var(--danger);">Select at least one subject</span>';
      html += '  </div>';
      html += '</div>';
    });

    container.innerHTML = html;
  }

  // ── TeacherProfileService (Teacher Subcollections Storage Engine) ──────────
  var TeacherProfileService = {
    getTeacherProfile: async function(schoolId, teacherId) {
      if (!schoolId || !teacherId) {
        return { teacherId: teacherId, customFields: {}, updatedAt: null, updatedBy: null };
      }
      try {
        var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
        var fs = window.firestore;
        var docRef = fs.doc(db, 'tenant_data', schoolId, 'teacher_profiles', teacherId);
        var snap = await fs.getDoc(docRef);
        if (snap.exists()) {
          var data = snap.data();
          return {
            teacherId: teacherId,
            customFields: data.customFields || {},
            updatedAt: data.updatedAt || null,
            updatedBy: data.updatedBy || null
          };
        }
      } catch (err) {
        console.warn('[TeacherProfileService] getTeacherProfile warning for ' + teacherId + ':', err);
      }
      return { teacherId: teacherId, customFields: {}, updatedAt: null, updatedBy: null };
    },

    saveTeacherWithProfile: async function(schoolId, coreTeacherData, customFieldValues, expectedUpdatedAt) {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
        console.warn("[Security] Write blocked: Super Admin impersonation mode.");
        SchoolApp.showToast("View-only mode. Changes not saved during impersonation.", "warning");
        return { success: false, reason: 'impersonating' };
      }

      var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
      var fs = window.firestore;
      var teacherId = coreTeacherData.id;

      var profileDocRef = fs.doc(db, 'tenant_data', schoolId, 'teacher_profiles', teacherId);
      var rootDocRef = fs.doc(db, 'tenant_data', schoolId);

      // Stale-Write Protection: Check if server doc was updated since this edit form opened
      if (expectedUpdatedAt) {
        try {
          var liveSnap = await fs.getDoc(profileDocRef);
          if (liveSnap.exists()) {
            var liveData = liveSnap.data();
            var liveUpdatedAt = liveData && liveData.updatedAt;
            if (liveUpdatedAt && liveUpdatedAt !== expectedUpdatedAt) {
              console.warn('[TeacherProfileService] Stale write collision detected. Server:', liveUpdatedAt, 'Local expected:', expectedUpdatedAt);
              return {
                success: false,
                staleConflict: true,
                serverData: liveData,
                pendingCustomFields: customFieldValues
              };
            }
          }
        } catch (e) {
          console.warn('[TeacherProfileService] Stale check error (proceeding):', e);
        }
      }

      var nowIso = new Date().toISOString();
      var updatedByInfo = {
        uid: (SchoolApp.currentUser && SchoolApp.currentUser.uid) || 'admin',
        name: (SchoolApp.currentUser && (SchoolApp.currentUser.name || SchoolApp.currentUser.email)) || 'Admin'
      };

      // Profile doc
      var profileDoc = {
        teacherId: teacherId,
        schoolId: schoolId,
        customFields: customFieldValues || {},
        updatedAt: nowIso,
        updatedBy: updatedByInfo
      };

      // Update root teachers array in memory
      var currentTeachers = (SchoolApp.store.teachers || []).slice();
      var existingIdx = currentTeachers.findIndex(function(t) { return t.id === teacherId; });
      if (existingIdx !== -1) {
        currentTeachers[existingIdx] = Object.assign({}, currentTeachers[existingIdx], coreTeacherData);
      } else {
        currentTeachers.push(coreTeacherData);
      }

      // Temporarily stage in store to build and guard the full root payload
      var prevStoreTeachers = SchoolApp.store.teachers;
      SchoolApp.store.teachers = currentTeachers;

      var prep = (typeof SchoolApp.prepareSavePayload === 'function') ? SchoolApp.prepareSavePayload() : null;
      var rootPayload = (prep && prep.success) ? prep.payload : { teachers: currentTeachers };
      if (SchoolApp.store.settings && SchoolApp.store.settings.credentialsIsolated === true) {
        if (Array.isArray(rootPayload.teachers)) {
          rootPayload.teachers.forEach(function(t) { if (t) delete t.password; });
        }
      }
      if (prep && !prep.success) {
        SchoolApp.store.teachers = prevStoreTeachers; // revert on validation failure
        return { success: false, reason: prep.reason || 'Validation failed' };
      }

      // Construct atomic writeBatch writing the exact guarded rootPayload and teacher profile
      var batch = fs.writeBatch(db);
      batch.set(rootDocRef, rootPayload, { merge: true });
      batch.set(profileDocRef, profileDoc);

      await batch.commit();

      // Commit to local in-memory store and cache
      SchoolApp.store.teachers = currentTeachers;
      try {
        var cachedRaw = localStorage.getItem('cached_tenant_data_' + schoolId);
        if (cachedRaw) {
          var cached = JSON.parse(cachedRaw);
          cached.teachers = currentTeachers;
          localStorage.setItem('cached_tenant_data_' + schoolId, JSON.stringify(cached));
        }
      } catch (err) {
        console.warn('Cache update warning:', err);
      }

      return { success: true, updatedAt: nowIso };
    }
  };

  window.TeacherProfileService = TeacherProfileService;

  function showTeacherStaleWriteDiffModal(teacher, serverData, pendingCustomFields, expectedUpdatedAt) {
    var defs = (SchoolApp.store.settings && SchoolApp.store.settings.customFieldDefinitions && SchoolApp.store.settings.customFieldDefinitions.teacher) || [];
    var serverFields = serverData.customFields || {};
    var serverBy = (serverData.updatedBy && serverData.updatedBy.name) ? serverData.updatedBy.name : 'Another Administrator';
    var serverTime = serverData.updatedAt ? new Date(serverData.updatedAt).toLocaleTimeString() : 'recently';

    var html = '<div style="margin-bottom:16px;">';
    html += '<div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:8px; padding:12px; margin-bottom:16px;">';
    html += '<p style="margin:0; font-size:13px; color:#EF4444; font-weight:600;"><span class="material-icons-round" style="vertical-align:middle; font-size:18px;">warning</span> Concurrency Conflict Detected</p>';
    html += '<p style="margin:6px 0 0 0; font-size:12px; color:var(--text-secondary); line-height:1.5;">This teacher profile was updated on the server by <strong>' + SchoolApp.escapeHTML(serverBy) + '</strong> at ' + SchoolApp.escapeHTML(serverTime) + ' after you opened the form. Your unsaved changes were NOT overwritten.</p>';
    html += '</div>';

    html += '<table style="width:100%; border-collapse:collapse; font-size:12px; border:1px solid var(--border-color);">';
    html += '<thead style="background:var(--bg-tertiary);">';
    html += '<tr><th style="padding:8px; text-align:left; border-bottom:1px solid var(--border-color);">Field</th><th style="padding:8px; text-align:left; border-bottom:1px solid var(--border-color); color:#10B981;">Server Value (Current)</th><th style="padding:8px; text-align:left; border-bottom:1px solid var(--border-color); color:#F59E0B;">Your Pending Value</th></tr>';
    html += '</thead><tbody>';

    defs.forEach(function(def) {
      if (def.status === 'archived') return;
      var sVal = serverFields[def.fieldId] || '—';
      var pVal = (pendingCustomFields && pendingCustomFields[def.fieldId]) || '—';
      var isDiff = String(sVal).trim() !== String(pVal).trim();
      var rowStyle = isDiff ? 'background:rgba(245,158,11,0.08); font-weight:600;' : '';
      html += '<tr style="' + rowStyle + '">';
      html += '<td style="padding:8px; border-bottom:1px solid var(--border-color);">' + SchoolApp.escapeHTML(def.label) + '</td>';
      html += '<td style="padding:8px; border-bottom:1px solid var(--border-color); color:#10B981;">' + SchoolApp.escapeHTML(String(sVal)) + '</td>';
      html += '<td style="padding:8px; border-bottom:1px solid var(--border-color); color:#F59E0B;">' + SchoolApp.escapeHTML(String(pVal)) + '</td>';
      html += '</tr>';
    });

    html += '</tbody></table></div>';

    var footerHTML = '<button class="btn btn-secondary" onclick="SchoolApp.closeModal()">Close</button>';
    footerHTML += '<button class="btn btn-primary" id="t-conflict-reload-server-btn"><span class="material-icons-round">refresh</span> Reload Server Data</button>';

    SchoolApp.showModal('Conflict: Stale Write Detected', html, footerHTML);

    var reloadBtn = document.getElementById('t-conflict-reload-server-btn');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', function() {
        SchoolApp.closeModal();
        setTimeout(function() {
          showTeacherForm(teacher);
        }, 150);
      });
    }
  }

  var _currentEditingTeacherLoadedUpdatedAt = null;
  var _currentEditingTeacherInitialCustomFields = {};

  async function showTeacherForm(teacher) {
    var isEdit = !!teacher;
    var settings = SchoolApp.store.settings || {};
    var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default';
    var classes = settings.classes || (settings.schoolInfo && settings.schoolInfo.classes) || [];
    var rawSections = settings.sections || {};
    var sections = [];
    if (Array.isArray(rawSections)) {
      sections = rawSections;
    } else if (typeof rawSections === 'object') {
      var allSecs = new Set();
      Object.values(rawSections).forEach(function(arr) {
        if (Array.isArray(arr)) arr.forEach(function(s) { allSecs.add(s); });
      });
      sections = Array.from(allSecs);
    }

    _currentEditingTeacherLoadedUpdatedAt = null;
    _currentEditingTeacherInitialCustomFields = {};

    if (isEdit) {
      SchoolApp.showLoader('Loading teacher profile...');
      try {
        var profile = await TeacherProfileService.getTeacherProfile(schoolId, teacher.id);
        _currentEditingTeacherLoadedUpdatedAt = profile.updatedAt || null;
        _currentEditingTeacherInitialCustomFields = profile.customFields || {};
      } catch (e) {
        console.warn('Failed to load teacher profile:', e);
      } finally {
        SchoolApp.hideLoader();
      }
    }

    var defs = (settings.customFieldDefinitions && settings.customFieldDefinitions.teacher) || [];
    var activeDefs = defs.filter(function(d) { return d.status !== 'archived'; })
                         .sort(function(a, b) { return (a.order || 0) - (b.order || 0); });

    var fieldsBySection = {
      personal: [],
      academic: [],
      employment: [],
      other: []
    };
    activeDefs.forEach(function(d) {
      var sec = d.section || 'other';
      if (!fieldsBySection[sec]) fieldsBySection[sec] = [];
      fieldsBySection[sec].push(d);
    });

    function renderTeacherCustomFieldsForSection(secList) {
      if (!secList || secList.length === 0) return '';
      var out = '';
      secList.forEach(function(d) {
        var val = isEdit ? (_currentEditingTeacherInitialCustomFields[d.fieldId] || '') : '';
        var wasInitiallyEmpty = isEdit && (!_currentEditingTeacherInitialCustomFields[d.fieldId]);
        var isRequired = !!d.required;
        var reqLabel = '';

        if (isRequired) {
          if (isEdit && wasInitiallyEmpty) {
            reqLabel = ' <span class="badge badge-warning" style="font-size:10px; margin-left:6px; background:rgba(245,158,11,0.15); color:#F59E0B; padding:2px 6px; border-radius:4px; font-weight:500;">Missing Info (Optional for existing record)</span>';
          } else {
            reqLabel = ' *';
          }
        } else {
          reqLabel = ' <span style="color:#9CA3AF;font-weight:400;font-size:12px;">(Optional)</span>';
        }

        var fullWidthClass = (d.type === 'text' && d.label.length > 25) ? ' full-width' : '';
        out += '<div class="form-group' + fullWidthClass + '">';
        out += '  <label class="form-label">' + SchoolApp.escapeHTML(d.label) + reqLabel + '</label>';

        if (d.type === 'dropdown') {
          var opts = Array.isArray(d.options) ? d.options : (typeof d.options === 'string' ? d.options.split(',').map(function(s){return s.trim();}) : []);
          out += '  <select class="form-select" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
          out += '    <option value="">Select ' + SchoolApp.escapeHTML(d.label) + '</option>';
          opts.forEach(function(opt) {
            out += '    <option value="' + SchoolApp.escapeHTML(opt) + '"' + (val === opt ? ' selected' : '') + '>' + SchoolApp.escapeHTML(opt) + '</option>';
          });
          out += '  </select>';
        } else if (d.type === 'yes/no') {
          out += '  <select class="form-select" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
          out += '    <option value="">Select</option>';
          out += '    <option value="Yes"' + (val === 'Yes' ? ' selected' : '') + '>Yes</option>';
          out += '    <option value="No"' + (val === 'No' ? ' selected' : '') + '>No</option>';
          out += '  </select>';
        } else if (d.type === 'number') {
          out += '  <input type="number" class="form-input" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '" value="' + SchoolApp.escapeHTML(String(val)) + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
        } else if (d.type === 'date') {
          out += '  <input type="date" class="form-input" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '" value="' + SchoolApp.escapeHTML(String(val)) + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
        } else if (d.type === 'phone') {
          out += '  <input type="tel" class="form-input" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '" maxlength="10" placeholder="10-digit number" value="' + SchoolApp.escapeHTML(String(val)) + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
        } else if (d.type === 'email') {
          out += '  <input type="email" class="form-input" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '" placeholder="name@example.com" value="' + SchoolApp.escapeHTML(String(val)) + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
        } else {
          // default text
          out += '  <input type="text" class="form-input" name="cf_' + d.fieldId + '" data-field-id="' + d.fieldId + '" value="' + SchoolApp.escapeHTML(String(val)) + '"' + ((isRequired && (!isEdit || !wasInitiallyEmpty)) ? ' required' : '') + '>';
        }

        out += '  <span class="form-error">Required</span>';
        out += '</div>';
      });
      return out;
    }

    var bodyHTML = '<form id="teacher-form" class="form-grid">';

    bodyHTML += '<div class="form-group"><label class="form-label">First Name *</label><input type="text" class="form-input" name="firstName" value="' + (teacher ? teacher.firstName : '') + '" required><span class="form-error">Required</span></div>';
    bodyHTML += '<div class="form-group"><label class="form-label">Last Name *</label><input type="text" class="form-input" name="lastName" value="' + (teacher ? teacher.lastName : '') + '" required><span class="form-error">Required</span></div>';
    bodyHTML += '<div class="form-group"><label class="form-label">Email *</label><input type="email" class="form-input" name="email" value="' + (teacher ? teacher.email : '') + '" required><span class="form-error">Valid email required</span></div>';
    if (isEdit) {
      bodyHTML += '<div class="form-group full-width" style="grid-column: span 2; background: rgba(37,99,235,0.08); padding: 10px; border-radius: 8px; border: 1px solid rgba(37,99,235,0.15); margin-bottom: 12px; margin-top: 4px;">';
      bodyHTML += '  <span style="font-size: 11px; font-weight: 700; color: var(--accent-secondary); text-transform: uppercase; letter-spacing: 0.5px; display: block; margin-bottom: 4px;">Login Email (used to sign in)</span>';
      bodyHTML += '  <strong style="color: var(--text-primary); font-size: 14px;">' + teacher.email + '</strong>';
      bodyHTML += '</div>';
    }
    bodyHTML += '<div class="form-group"><label class="form-label">Phone *</label><input type="text" class="form-input" name="phone" value="' + (teacher ? teacher.phone : '') + '" required><span class="form-error">Required</span></div>';

    // Personal Custom Fields
    bodyHTML += renderTeacherCustomFieldsForSection(fieldsBySection.personal);

    // Global subjects checkboxes selection
    bodyHTML += '<div class="form-group full-width"><label class="form-label">Subjects Taught *</label>';
    bodyHTML += '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; margin-top: 6px;">';
    getSubjects(teacher).forEach(function(s) {
      var isChecked = false;
      if (teacher) {
        if (Array.isArray(teacher.subject)) {
          isChecked = teacher.subject.indexOf(s) !== -1;
        } else if (typeof teacher.subject === 'string') {
          isChecked = teacher.subject.split(',').map(function(sub) { return sub.trim(); }).indexOf(s) !== -1;
        }
      }
      bodyHTML += '<label class="subject-cb-label"><input type="checkbox" value="' + s + '"' + (isChecked ? ' checked' : '') + ' class="subject-cb" style="width: 16px; height: 16px;"> ' + s + '</label>';
    });
    bodyHTML += '</div><span class="form-error" id="subject-error" style="display: none;">Select at least one subject</span></div>';

    bodyHTML += '<div class="form-group"><label class="form-label">Qualification *</label><input type="text" class="form-input" name="qualification" value="' + (teacher ? teacher.qualification : '') + '" required><span class="form-error">Required</span></div>';

    // Academic Custom Fields
    bodyHTML += renderTeacherCustomFieldsForSection(fieldsBySection.academic);

    bodyHTML += '<div class="form-group"><label class="form-label">Joining Date</label><input type="date" class="form-input" name="joiningDate" value="' + (teacher ? teacher.joiningDate : new Date().toISOString().split('T')[0]) + '"></div>';

    // Employment Custom Fields
    bodyHTML += renderTeacherCustomFieldsForSection(fieldsBySection.employment);

    bodyHTML += '<div class="form-group"><label class="form-label">Password' + (isEdit ? '' : ' *') + '</label><div class="password-wrapper"><input type="password" class="form-input" name="password" value="' + (isEdit ? '' : 'teacher123') + '" placeholder="' + (isEdit ? 'Leave blank to keep current' : 'Minimum 6 characters') + '"><i class="fa fa-eye toggle-password"></i></div><span class="form-error">Min 6 characters</span></div>';

    bodyHTML += '<div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">';
    ['Active', 'Inactive'].forEach(function(s) { bodyHTML += '<option value="' + s + '"' + (teacher && teacher.status === s ? ' selected' : '') + '>' + s + '</option>'; });
    bodyHTML += '</select></div>';

    // Assigned Classes Section (Organized & Responsive Card Grid)
    bodyHTML += '<div class="form-group full-width">';
    bodyHTML += '  <div class="assigned-classes-header">';
    bodyHTML += '    <label class="form-label" style="margin-bottom: 0;">Assigned Classes *</label>';
    bodyHTML += '    <span class="assigned-classes-hint">Select the classes & sections this teacher instructs</span>';
    bodyHTML += '  </div>';
    bodyHTML += '  <div class="assigned-classes-grid">';

    classes.forEach(function(c) {
      var displayCls = window.formatClassLabel ? window.formatClassLabel(c) : ((c && String(c).startsWith('Class ')) ? c : ('Class ' + c));
      bodyHTML += '    <div class="assigned-class-card">';
      bodyHTML += '      <div class="assigned-class-card-header">';
      bodyHTML += '        <span class="assigned-class-badge"><span class="material-icons-round">school</span> ' + displayCls + '</span>';
      bodyHTML += '      </div>';
      bodyHTML += '      <div class="assigned-class-sections-wrap">';

      sections.forEach(function(s) {
        var hasSection = true;
        if (typeof rawSections === 'object' && !Array.isArray(rawSections)) {
          hasSection = (rawSections[c] || []).indexOf(s) !== -1;
        }
        if (!hasSection) return;

        var checked = teacher && teacher.assignedClasses && teacher.assignedClasses.some(function(ac) {
          return String(ac.class).toLowerCase().trim() === String(c).toLowerCase().trim() &&
                 String(ac.section).toLowerCase().trim() === String(s).toLowerCase().trim();
        });

        bodyHTML += '        <label class="assigned-section-chip' + (checked ? ' is-selected' : '') + '">';
        bodyHTML += '          <input type="checkbox" class="class-assign-cb" data-class="' + c + '" data-section="' + s + '"' + (checked ? ' checked' : '') + '>';
        bodyHTML += '          <span class="section-chip-text">Sec ' + s + '</span>';
        bodyHTML += '        </label>';
      });

      bodyHTML += '      </div>';
      bodyHTML += '    </div>';
    });

    bodyHTML += '  </div>';
    bodyHTML += '  <span class="form-error" id="class-error" style="display: none;">Select at least one class</span>';
    bodyHTML += '</div>';

    // Class-Subject and Class Teacher Mapping Section
    bodyHTML += '<div class="form-group full-width" id="class-subject-mapping-section" style="margin-top: 15px; display: none;">';
    bodyHTML += '<label class="form-label">Class-Subject & Class Teacher Mapping *</label>';
    bodyHTML += '<div id="class-subject-mapping-container" style="display: flex; flex-direction: column; gap: 10px; margin-top: 8px;"></div>';
    bodyHTML += '</div>';

    // Other / Additional Custom Fields
    bodyHTML += renderTeacherCustomFieldsForSection(fieldsBySection.other);

    bodyHTML += '</form>';

    var footerHTML = '<button class="btn btn-secondary" onclick="SchoolApp.closeModal()">Cancel</button>';
    footerHTML += '<button class="btn btn-primary" id="teacher-save-btn"><span class="material-icons-round">save</span> ' + (isEdit ? 'Update' : 'Add') + ' Teacher</button>';

    SchoolApp.showModal((isEdit ? 'Edit' : 'Add New') + ' Teacher', bodyHTML, footerHTML);

    // Initial load of class-subject mapping
    updateClassSubjectMappingUI(teacher);

    // Attach dynamic listeners
    document.querySelectorAll('.class-assign-cb').forEach(function(cb) {
      cb.addEventListener('change', function() {
        var chip = this.closest('.assigned-section-chip');
        if (chip) {
          if (this.checked) chip.classList.add('is-selected');
          else chip.classList.remove('is-selected');
        }
        updateClassSubjectMappingUI(teacher);
      });
    });

    document.querySelectorAll('.subject-cb').forEach(function(cb) {
      cb.addEventListener('change', function() {
        updateClassSubjectMappingUI(teacher);
      });
    });

    document.getElementById('teacher-save-btn').addEventListener('click', function() {
      saveTeacher(teacher);
    });
  }

  async function saveTeacher(existing) {
    var saveBtn = document.getElementById('teacher-save-btn');
    if (saveBtn) {
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      saveBtn.setAttribute('data-original-text', saveBtn.textContent);
      saveBtn.textContent = 'Saving...';
    }

    var restoreSaveBtn = function() {
      if (saveBtn) {
        saveBtn.disabled = false;
        var orig = saveBtn.getAttribute('data-original-text');
        if (orig) saveBtn.textContent = orig;
      }
    };

    var form = document.getElementById('teacher-form');
    if (!form) {
      restoreSaveBtn();
      return;
    }

    var fields = {};
    var inputs = form.querySelectorAll('input[name], select[name]');
    var valid = true;

    inputs.forEach(function(input) {
      var name = input.name;
      // Skip Class Teacher / Subject checkbox inputs and custom field inputs, they are processed separately
      if (name.indexOf('ct-') === 0 || name.indexOf('sub-') === 0 || name.indexOf('cf_') === 0) return;

      var value = input.value.trim();
      fields[name] = value;

      var group = input.closest('.form-group');
      if (input.required && !value) {
        if (group) group.classList.add('error');
        valid = false;
      } else {
        if (group) group.classList.remove('error');
      }
    });

    // Validate email
    if (fields.email && !SchoolApp.utils.validate.email(fields.email)) {
      form.querySelector('[name="email"]').closest('.form-group').classList.add('error');
      valid = false;
    }

    // Validate password for new teachers
    if (!existing && fields.password && fields.password.length < 6) {
      form.querySelector('[name="password"]').closest('.form-group').classList.add('error');
      valid = false;
    }

    // Collect global subjects
    var selectedGlobalSubjects = [];
    form.querySelectorAll('.subject-cb:checked').forEach(function(cb) {
      selectedGlobalSubjects.push(cb.value);
    });

    if (selectedGlobalSubjects.length === 0) {
      document.getElementById('subject-error').style.display = 'block';
      valid = false;
    } else {
      document.getElementById('subject-error').style.display = 'none';
    }

    // Collect assigned classes and mappings
    var assignedClasses = [];
    var classTeacherOf = [];
    var subjectTeacherOf = [];

    form.querySelectorAll('.class-assign-cb:checked').forEach(function(cb) {
      var clsVal = cb.getAttribute('data-class');
      var secVal = cb.getAttribute('data-section');
      if (clsVal && secVal) {
        var classSectionStr = clsVal + '-' + secVal;
        assignedClasses.push({
          class: String(clsVal).trim(),
          section: String(secVal).trim()
        });

        // Check if Class Teacher checkbox is checked for this class
        var ctInput = form.querySelector('input[name="ct-' + classSectionStr + '"]');
        if (ctInput && ctInput.checked) {
          classTeacherOf.push({
            class: String(clsVal).trim(),
            section: String(secVal).trim()
          });
        }

        // Collect checked subjects for this class
        var classSubCbs = form.querySelectorAll('input[name="sub-' + classSectionStr + '"]:checked');
        var subErrorEl = document.getElementById('sub-error-' + classSectionStr);
        if (classSubCbs.length === 0) {
          if (subErrorEl) subErrorEl.style.display = 'block';
          valid = false;
        } else {
          if (subErrorEl) subErrorEl.style.display = 'none';
          classSubCbs.forEach(function(subCb) {
            subjectTeacherOf.push({
              class: String(clsVal).trim(),
              section: String(secVal).trim(),
              subject: String(subCb.value).trim()
            });
          });
        }
      }
    });

    if (assignedClasses.length === 0) {
      document.getElementById('class-error').style.display = 'block';
      valid = false;
    } else {
      document.getElementById('class-error').style.display = 'none';
    }

    // Validate custom fields with soft validation for old records
    var customFieldValues = {};
    var defs = (SchoolApp.store.settings && SchoolApp.store.settings.customFieldDefinitions && SchoolApp.store.settings.customFieldDefinitions.teacher) || [];
    var activeDefs = defs.filter(function(d) { return d.status !== 'archived'; });

    activeDefs.forEach(function(def) {
      var input = form.querySelector('[name="cf_' + def.fieldId + '"]');
      if (!input) return;
      var val = input.value.trim();
      customFieldValues[def.fieldId] = val;

      var group = input.closest('.form-group');
      var wasInitiallyEmpty = existing && (!_currentEditingTeacherInitialCustomFields || !_currentEditingTeacherInitialCustomFields[def.fieldId]);

      if (def.required) {
        if (existing && wasInitiallyEmpty && !val) {
          // Soft validation for existing teacher who had this field empty: allow saving!
          if (group) group.classList.remove('error');
        } else {
          // Hard validation
          if (!val) {
            if (group) group.classList.add('error');
            valid = false;
          } else {
            if (group) group.classList.remove('error');
          }
        }
      }

      // Format validation for phone / email custom fields
      if (val) {
        if (def.type === 'phone' && !/^\d{10}$/.test(val)) {
          if (group) group.classList.add('error');
          valid = false;
        } else if (def.type === 'email' && !SchoolApp.utils.validate.email(val)) {
          if (group) group.classList.add('error');
          valid = false;
        }
      }
    });

    if (!valid) {
      restoreSaveBtn();
      SchoolApp.showToast('Please fill all required fields correctly.', 'error');
      return;
    }

    // SANITIZATION: Ensure NO custom field keys leak into fields
    Object.keys(fields).forEach(function(k) {
      if (k.startsWith('cf_') || k === 'customFields') {
        delete fields[k];
      }
    });

    // Enforce strict One Class Teacher Per Class Validation
    var conflictFound = false;
    var conflictingTeacherName = '';
    
    for (var i = 0; i < classTeacherOf.length; i++) {
      var proposedCT = classTeacherOf[i];
      var propClass = String(proposedCT.class).toLowerCase().trim();
      var propSection = String(proposedCT.section).toLowerCase().trim();

      // Find if any other teacher has this class/section in classTeacherOf
      var conflictingTeacher = (SchoolApp.store.teachers || []).find(function(t) {
        if (existing && t.id === existing.id) return false; // skip current teacher
        var otherCT = t.classTeacherOf || [];
        return otherCT.some(function(item) {
          return String(item.class).toLowerCase().trim() === propClass &&
                 String(item.section).toLowerCase().trim() === propSection;
        });
      });

      if (conflictingTeacher) {
        conflictFound = true;
        conflictingTeacherName = conflictingTeacher.firstName + ' ' + conflictingTeacher.lastName;
        break;
      }
    }

    if (conflictFound) {
      restoreSaveBtn();
      SchoolApp.showToast('Validation Error: ' + conflictingTeacherName + ' is already assigned as the Class Teacher for this class.', 'error');
      return;
    }

    // Assign collected values
    fields.subject = selectedGlobalSubjects.join(', ');
    fields.assignedClasses = assignedClasses;
    fields.classTeacherOf = classTeacherOf;
    fields.subjectTeacherOf = subjectTeacherOf;

    var isNewTeacher = !existing;
    var rawPasswordInput = form.querySelector('[name="password"]') ? form.querySelector('[name="password"]').value.trim() : '';

    if (SchoolApp.store.settings && SchoolApp.store.settings.credentialsIsolated === true) {
      if (isNewTeacher) {
        fields.id = SchoolApp.generateId();
        var rawPassword = rawPasswordInput || 'teacher123';
        try {
          var idToken = await SchoolApp.getFreshAuthToken();
          var resp = await fetch('/api/manage-credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              idToken: idToken,
              schoolId: (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default',
              action: 'add-teacher',
              teacherData: fields,
              rawPassword: rawPassword
            })
          });
          var resData = await resp.json();
          if (!resp.ok) throw new Error(resData.error || 'Server error creating teacher.');
          fields.id = resData.teacherId || fields.id;
          fields.password = 'PROTECTED';
          if (!SchoolApp.store.teachers) SchoolApp.store.teachers = [];
          if (!SchoolApp.store.teachers.some(function(t) { return t && t.id === fields.id; })) {
            SchoolApp.store.teachers.push(fields);
          }
          SchoolApp.showToast('Teacher added successfully via secure server.', 'success');
          SchoolApp.closeModal();
          render();
          checkExamAccess();
          return;
        } catch (err) {
          restoreSaveBtn();
          console.error('[Teachers] Server add teacher failed:', err);
          var msg = (err && err.message) || '';
          if (msg.includes('Session expired')) {
            SchoolApp.showToast('Session expired, please login again.', 'error');
          } else {
            SchoolApp.showToast('Failed to add teacher: ' + msg, 'error');
          }
          // Rollback local state: no half-added teacher in store (store.teachers was not pushed)
          return;
        }
      } else {
        fields.id = existing.id;
        fields.password = existing.password;
        if (rawPasswordInput) {
          try {
            var idToken = await SchoolApp.getFreshAuthToken();
            var resp = await fetch('/api/manage-credentials', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                idToken: idToken,
                schoolId: (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default',
                action: 'set-teacher-password',
                teacherId: existing.id,
                newPassword: rawPasswordInput
              })
            });
            var resData = await resp.json();
            if (!resp.ok) throw new Error(resData.error || 'Server error updating teacher password.');
            SchoolApp.showToast('Teacher password updated via secure server.', 'success');
          } catch (err) {
            restoreSaveBtn();
            console.error('[Teachers] Server update teacher password failed:', err);
            var msg = (err && err.message) || '';
            if (msg.includes('Session expired')) {
              SchoolApp.showToast('Session expired, please login again.', 'error');
            } else {
              SchoolApp.showToast('Failed to update teacher password: ' + msg, 'error');
            }
            return;
          }
        }
      }
    } else {
      // Legacy unisolated behavior
      if (existing) {
        fields.id = existing.id;
        if (!fields.password) {
          fields.password = existing.password; // Keep existing password hash untouched
        } else if (!AuthUtils.isHashed(fields.password)) {
          fields.password = await AuthUtils.hashPassword(fields.password);
        }
      } else {
        fields.id = SchoolApp.generateId();
        var rawPassword = rawPasswordInput || 'teacher123';
        fields.password = rawPassword;
        if (fields.password && !AuthUtils.isHashed(fields.password)) {
          fields.password = await AuthUtils.hashPassword(fields.password);
        }
      }
    }

    var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default';
    var hasCustomFieldDefinitions = defs.length > 0;

    if (!hasCustomFieldDefinitions && !_currentEditingTeacherLoadedUpdatedAt) {
      // ZERO CUSTOM FIELDS SAVE PATH (Schools like SVM, IPS, KKGS before adding teacher custom fields)
      // Save directly via SchoolApp.save() — 100% byte-identical save path and data
      if (existing) {
        var idx = SchoolApp.store.teachers.findIndex(function(t) { return t.id === existing.id; });
        if (idx !== -1) {
          Object.assign(SchoolApp.store.teachers[idx], fields);
          SchoolApp.showToast('Teacher updated successfully.', 'success');
        }
      } else {
        SchoolApp.store.teachers.push(fields);
        SchoolApp.showToast('Teacher added successfully.', 'success');
      }

      await SchoolApp.save();
      if (existing && String(fields.status || 'Active').trim().toLowerCase() !== 'active') {
        SchoolApp.getFreshAuthToken().then(function(tok) {
          if (!tok) return;
          fetch('/api/manage-credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: tok, schoolId: schoolId, action: 'revoke-teacher-access', teacherId: existing.id })
          }).catch(function() {});
        }).catch(function() {});
      }
      SchoolApp.closeModal();
      render();
      checkExamAccess();
      return;
    }

    // Execute atomic save via TeacherProfileService
    var saveResult = await TeacherProfileService.saveTeacherWithProfile(
      schoolId,
      fields,
      customFieldValues,
      _currentEditingTeacherLoadedUpdatedAt
    );

    if (saveResult && saveResult.staleConflict) {
      restoreSaveBtn();
      showTeacherStaleWriteDiffModal(
        existing,
        saveResult.serverData,
        saveResult.pendingCustomFields,
        _currentEditingTeacherLoadedUpdatedAt
      );
      return;
    }

    if (saveResult && saveResult.success) {
      if (existing && String(fields.status || 'Active').trim().toLowerCase() !== 'active') {
        SchoolApp.getFreshAuthToken().then(function(tok) {
          if (!tok) return;
          fetch('/api/manage-credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: tok, schoolId: schoolId, action: 'revoke-teacher-access', teacherId: existing.id })
          }).catch(function() {});
        }).catch(function() {});
      }
      var successMessage = existing ? 'Teacher updated successfully.' : 'Teacher added successfully.';
      SchoolApp.showToast(successMessage, 'success');
      SchoolApp.closeModal();
      render();
      checkExamAccess();
    } else {
      restoreSaveBtn();
      SchoolApp.showToast((saveResult && saveResult.reason) || 'Failed to save teacher.', 'error');
    }

    function checkExamAccess() {
      var activeTerms = Object.values(SchoolApp.store.examTerms || {}).filter(function(t) {
        return t.status !== 'locked';
      });

      var missingEntries = [];
      var teacherName = fields.firstName + ' ' + (fields.lastName || '');

      var uniqueKeys = {};
      (fields.subjectTeacherOf || []).forEach(function(assignment) {
        var assignedSub = assignment.subject;
        var assignedCls = assignment.class;
        var assignedSec = assignment.section;

        activeTerms.forEach(function(term) {
          var examSubs = (SchoolApp.store.examSubjects && 
                          SchoolApp.store.examSubjects[term.id] && 
                          SchoolApp.store.examSubjects[term.id][assignedCls] && 
                          SchoolApp.store.examSubjects[term.id][assignedCls].subjects) || [];

          var subjectsMatch = window.subjectsMatch || function(s1, s2) {
            if (!s1 || !s2) return false;
            return String(s1).toLowerCase().trim() === String(s2).toLowerCase().trim();
          };

          var exists = examSubs.some(function(es) {
            return subjectsMatch(es.name, assignedSub);
          });

          if (!exists) {
            var key = term.id + '_' + assignedCls + '_' + assignedSub;
            if (!uniqueKeys[key]) {
              uniqueKeys[key] = {
                termId: term.id,
                termName: term.name,
                classId: assignedCls,
                subjectName: assignedSub,
                sections: []
              };
            }
            if (uniqueKeys[key].sections.indexOf(assignedSec) === -1) {
              uniqueKeys[key].sections.push(assignedSec);
            }
          }
        });
      });

      var missingList = Object.values(uniqueKeys);
      if (missingList.length === 0) return;

      var escapeHTML = function(str) {
        return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      };

      var warningHtml = '<div style="font-size: 14px; line-height: 1.6; color: var(--text-primary); padding: 8px 0; max-height: 400px; overflow-y: auto; padding-right: 6px;">';
      
      missingList.forEach(function(entry, idx) {
        var displaySections = entry.sections.map(function(s) { return entry.classId + '-' + s; }).join(', ');
        
        warningHtml += '<div style="margin-bottom: 16px; background: rgba(245, 158, 11, 0.05); border: 1px solid rgba(245, 158, 11, 0.15); border-radius: 8px; padding: 14px;">';
        warningHtml += '  <div style="font-weight: 600; margin-bottom: 8px; display: flex; align-items: flex-start; gap: 6px;">';
        warningHtml += '    <span class="material-icons-round" style="color: #f59e0b; font-size: 18px; margin-top: 2px;">warning</span>';
        warningHtml += '    <span>⚠️ ' + escapeHTML(entry.subjectName) + ' is assigned to ' + escapeHTML(teacherName) + ' but is not configured in ' + escapeHTML(entry.termName) + ' &mdash; Class ' + escapeHTML(displaySections) + '</span>';
        warningHtml += '  </div>';
        
        warningHtml += '  <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 8px; font-weight: 500;">Configure as:</div>';
        warningHtml += '  <div style="display: flex; flex-direction: column; gap: 8px; padding-left: 4px;">';
        
        warningHtml += '    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">';
        warningHtml += '      <input type="radio" name="config-type-' + idx + '" value="Theory" style="margin: 0;">';
        warningHtml += '      <span>Theory (Full: 100, Pass: 33)</span>';
        warningHtml += '    </label>';
        
        warningHtml += '    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">';
        warningHtml += '      <input type="radio" name="config-type-' + idx + '" value="Practical" checked style="margin: 0;">';
        warningHtml += '      <span>Practical (Full: 50, Pass: 17) <span style="font-size: 11px; color: var(--text-muted);">(default)</span></span>';
        warningHtml += '    </label>';
        
        warningHtml += '    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">';
        warningHtml += '      <input type="radio" name="config-type-' + idx + '" value="Internal" style="margin: 0;">';
        warningHtml += '      <span>Internal (Full: 25, Pass: 8)</span>';
        warningHtml += '    </label>';
        
        warningHtml += '    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">';
        warningHtml += '      <input type="radio" name="config-type-' + idx + '" value="Custom" style="margin: 0;" id="radio-custom-' + idx + '">';
        warningHtml += '      <span>Custom: Full <input type="number" id="custom-full-' + idx + '" value="50" style="width: 55px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; padding: 2px 6px; color: var(--text-primary); font-size:12px; text-align:center;"> Pass <input type="number" id="custom-pass-' + idx + '" value="17" style="width: 50px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; padding: 2px 6px; color: var(--text-primary); font-size:12px; text-align:center;"></span>';
        warningHtml += '    </label>';
        
        warningHtml += '  </div>';
        warningHtml += '</div>';
      });

      warningHtml += '<p style="margin: 12px 0 0 0; font-weight: 500;">Would you like to add the missing subjects to these exam terms now?</p>';
      warningHtml += '</div>';

      var footerHTML = '<button class="btn btn-secondary" id="warning-skip-btn">Skip</button>';
      footerHTML += '<button class="btn btn-primary" id="warning-add-now-btn"><span class="material-icons-round" style="font-size:16px; vertical-align:middle; margin-right:4px;">add_task</span>Add Now</button>';

      SchoolApp.showModal('Exam Configuration Warning', warningHtml, footerHTML);

      missingList.forEach(function(entry, idx) {
        var customFullInput = document.getElementById('custom-full-' + idx);
        var customPassInput = document.getElementById('custom-pass-' + idx);
        var customRadio = document.getElementById('radio-custom-' + idx);

        var selectCustomRadio = function() {
          if (customRadio) customRadio.checked = true;
        };

        if (customFullInput) {
          customFullInput.addEventListener('focus', selectCustomRadio);
          customFullInput.addEventListener('input', selectCustomRadio);
        }
        if (customPassInput) {
          customPassInput.addEventListener('focus', selectCustomRadio);
          customPassInput.addEventListener('input', selectCustomRadio);
        }
      });

      var skipBtn = document.getElementById('warning-skip-btn');
      if (skipBtn) {
        skipBtn.addEventListener('click', function() {
          SchoolApp.closeModal();
        });
      }

      var addNowBtn = document.getElementById('warning-add-now-btn');
      if (addNowBtn) {
        addNowBtn.addEventListener('click', async function() {
          addNowBtn.disabled = true;
          addNowBtn.innerHTML = 'Adding...';

          if (!SchoolApp.store.examSubjects) {
            SchoolApp.store.examSubjects = {};
          }

          missingList.forEach(function(entry, idx) {
            var selectedType = 'Practical';
            var selectedFull = 50;
            var selectedPass = 17;

            var checkedRadio = document.querySelector('input[name="config-type-' + idx + '"]:checked');
            if (checkedRadio) {
              selectedType = checkedRadio.value;
            }

            if (selectedType === 'Theory') {
              selectedFull = 100;
              selectedPass = 33;
            } else if (selectedType === 'Practical') {
              selectedFull = 50;
              selectedPass = 17;
            } else if (selectedType === 'Internal') {
              selectedFull = 25;
              selectedPass = 8;
            } else if (selectedType === 'Custom') {
              var customFullInput = document.getElementById('custom-full-' + idx);
              var customPassInput = document.getElementById('custom-pass-' + idx);
              selectedFull = customFullInput ? parseInt(customFullInput.value) || 50 : 50;
              selectedPass = customPassInput ? parseInt(customPassInput.value) || 17 : 17;
              selectedType = 'Theory';
            }

            if (!SchoolApp.store.examSubjects[entry.termId]) {
              SchoolApp.store.examSubjects[entry.termId] = {};
            }
            if (!SchoolApp.store.examSubjects[entry.termId][entry.classId]) {
              SchoolApp.store.examSubjects[entry.termId][entry.classId] = { subjects: [] };
            }

            var list = SchoolApp.store.examSubjects[entry.termId][entry.classId].subjects;
            var subId = 'subj_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 4);

            list.push({
              id: subId,
              name: entry.subjectName,
              code: entry.subjectName.substring(0, 4).toUpperCase(),
              type: selectedType,
              fullMarks: selectedFull,
              passMarks: selectedPass,
              hasExam: true,
              isOptional: false,
              order: list.length + 1
            });
          });

          var success = await SchoolApp.save();
          SchoolApp.closeModal();
          if (success) {
            SchoolApp.showToast('Subjects successfully added to Exam configuration.', 'success');
            if (SchoolApp.modules.exams && typeof SchoolApp.modules.exams.render === 'function') {
              SchoolApp.modules.exams.render();
            }
          }
        });
      }
    }

    if (isNewTeacher) {
      var hostname = window.location.hostname;
      var activeSchool = (SchoolApp.store.schools || []).find(function(s) { return s.school_id === SchoolApp.store.currentSchoolId; });
      var subdomainUrl = '';
      if (activeSchool && activeSchool.subdomain) {
        if (hostname.indexOf('localhost') !== -1) {
          subdomainUrl = activeSchool.subdomain + '.localhost' + (window.location.port ? ':' + window.location.port : '');
        } else {
          subdomainUrl = activeSchool.subdomain + '.ctrlshifts.in';
        }
      } else {
        subdomainUrl = window.location.host;
      }
      
      var escapeHTMLStr = function(str) {
        return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      };

      setTimeout(function() {
        SchoolApp.showModal('Teacher Added!', 
          '<div style="padding: 10px; text-align: center;">' +
          '  <div style="font-size: 48px; margin-bottom: 16px;">🎉</div>' +
          '  <h3 style="margin-bottom: 8px;">Teacher Account Created!</h3>' +
          '  <p style="margin-bottom: 16px; color: var(--text-secondary); font-size: 13px;">Please share these login credentials with the teacher:</p>' +
          '  <div style="background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 16px; text-align: left; max-width: 400px; margin: 0 auto; display: flex; flex-direction: column; gap: 8px; font-size: 13px;">' +
          '    <div><strong>Login ID:</strong> <span style="font-family: monospace; font-size: 14px; color: #60a5fa; margin-left: 6px;">' + escapeHTMLStr(fields.email) + '</span></div>' +
          '    <div><strong>Password:</strong> <span style="font-family: monospace; font-size: 14px; color: #60a5fa; margin-left: 6px;">' + escapeHTMLStr(rawPassword) + '</span></div>' +
          '    <div><strong>Sign-in Link:</strong> <a href="' + window.location.protocol + '//' + subdomainUrl + '" target="_blank" style="color: var(--accent-secondary); font-family: monospace; font-size: 13px; margin-left: 6px; text-decoration: underline;">' + subdomainUrl + '</a></div>' +
          '  </div>' +
          '</div>',
          '<button class="btn btn-primary" id="teacher-added-done-btn">Done</button>'
        );

        var doneBtn = document.getElementById('teacher-added-done-btn');
        if (doneBtn) {
          doneBtn.addEventListener('click', function() {
            SchoolApp.closeModal();
            checkExamAccess();
          });
        }
      }, 200);
    } else {
      checkExamAccess();
    }
  }

  async function viewTeacher(id) {
    var teacher = SchoolApp.store.teachers.find(function(t) { return t.id === id; });
    if (!teacher) return;

    var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default';
    var profile = await TeacherProfileService.getTeacherProfile(schoolId, teacher.id);
    var customFields = (profile && profile.customFields) || {};

    var defs = (SchoolApp.store.settings && SchoolApp.store.settings.customFieldDefinitions && SchoolApp.store.settings.customFieldDefinitions.teacher) || [];
    var activeDefs = defs.filter(function(d) { return d.status !== 'archived'; })
                         .sort(function(a, b) { return (a.order || 0) - (b.order || 0); });

    var fieldsBySection = {
      personal: [],
      academic: [],
      employment: [],
      other: []
    };
    activeDefs.forEach(function(d) {
      var sec = d.section || 'other';
      if (!fieldsBySection[sec]) fieldsBySection[sec] = [];
      fieldsBySection[sec].push(d);
    });

    var initials = SchoolApp.getInitials(teacher.firstName, teacher.lastName);
    var color = SchoolApp.getAvatarColor(teacher.firstName + teacher.lastName);

    // Count students in assigned classes
    var studentCount = 0;
    (teacher.assignedClasses || []).forEach(function(ac) {
      studentCount += SchoolApp.store.students.filter(function(s) {
        return s.class === ac.class && s.section === ac.section;
      }).length;
    });

    var html = '<div class="detail-header">';
    html += '<div class="avatar avatar-xl" data-color="' + color + '">' + initials + '</div>';
    html += '<div><div class="detail-name">' + teacher.firstName + ' ' + teacher.lastName + '</div>';
    html += '<div class="detail-subtitle">' + teacher.subject + '</div>';
    html += '<span class="badge ' + (teacher.status === 'Active' ? 'badge-success' : 'badge-danger') + '">' + teacher.status + '</span>';
    html += '</div></div>';

    // Personal Information
    html += '<div class="detail-section"><h4><span class="material-icons-round">person</span> Personal Information</h4><div class="detail-grid">';
    html += '<div class="detail-item"><span class="detail-item-label">Email</span><span class="detail-item-value">' + teacher.email + '</span></div>';
    html += '<div class="detail-item"><span class="detail-item-label">Phone</span><span class="detail-item-value">' + teacher.phone + '</span></div>';
    fieldsBySection.personal.forEach(function(d) {
      var val = customFields[d.fieldId];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        html += '<div class="detail-item"><span class="detail-item-label">' + SchoolApp.escapeHTML(d.label) + '</span><span class="detail-item-value">' + SchoolApp.escapeHTML(String(val)) + '</span></div>';
      }
    });
    html += '</div></div>';

    // Professional & Academic Information
    html += '<div class="detail-section"><h4><span class="material-icons-round">work</span> Professional & Academic Information</h4><div class="detail-grid">';
    html += '<div class="detail-item"><span class="detail-item-label">Subject</span><span class="detail-item-value">' + teacher.subject + '</span></div>';
    html += '<div class="detail-item"><span class="detail-item-label">Qualification</span><span class="detail-item-value">' + teacher.qualification + '</span></div>';
    fieldsBySection.academic.forEach(function(d) {
      var val = customFields[d.fieldId];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        html += '<div class="detail-item"><span class="detail-item-label">' + SchoolApp.escapeHTML(d.label) + '</span><span class="detail-item-value">' + SchoolApp.escapeHTML(String(val)) + '</span></div>';
      }
    });
    html += '<div class="detail-item"><span class="detail-item-label">Total Students</span><span class="detail-item-value">' + studentCount + '</span></div>';
    html += '</div></div>';

    // Employment Information
    html += '<div class="detail-section"><h4><span class="material-icons-round">badge</span> Employment Information</h4><div class="detail-grid">';
    html += '<div class="detail-item"><span class="detail-item-label">Joining Date</span><span class="detail-item-value">' + SchoolApp.formatDate(teacher.joiningDate) + '</span></div>';
    fieldsBySection.employment.forEach(function(d) {
      var val = customFields[d.fieldId];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        html += '<div class="detail-item"><span class="detail-item-label">' + SchoolApp.escapeHTML(d.label) + '</span><span class="detail-item-value">' + SchoolApp.escapeHTML(String(val)) + '</span></div>';
      }
    });
    html += '</div></div>';

    // Additional / Other Custom Fields
    if (fieldsBySection.other.some(function(d) { return customFields[d.fieldId]; })) {
      html += '<div class="detail-section"><h4><span class="material-icons-round">more_horiz</span> Additional Information</h4><div class="detail-grid">';
      fieldsBySection.other.forEach(function(d) {
        var val = customFields[d.fieldId];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          html += '<div class="detail-item"><span class="detail-item-label">' + SchoolApp.escapeHTML(d.label) + '</span><span class="detail-item-value">' + SchoolApp.escapeHTML(String(val)) + '</span></div>';
        }
      });
      html += '</div></div>';
    }

    html += '<div class="detail-section"><h4><span class="material-icons-round">class</span> Assigned Classes</h4>';
    html += '<div style="display:flex;flex-wrap:wrap;gap:8px">';
    (teacher.assignedClasses || []).forEach(function(ac) {
      var classStudents = SchoolApp.store.students.filter(function(s) { return s.class === ac.class && s.section === ac.section; }).length;
      var clsLabel = window.formatClassLabel ? window.formatClassLabel(ac.class) : ((ac.class && ac.class.startsWith('Class ')) ? ac.class : ('Class ' + (ac.class || '')));
      html += '<span class="badge badge-info">' + clsLabel + '-' + ac.section + ' (' + classStudents + ' students)</span>';
    });
    html += '</div></div>';

    if (teacher.classTeacherOf && teacher.classTeacherOf.length > 0) {
      html += '<div class="detail-section"><h4><span class="material-icons-round" style="color: #f59e0b;">stars</span> Class Teacher Assignment</h4>';
      html += '<div style="display:flex;flex-wrap:wrap;gap:8px">';
      teacher.classTeacherOf.forEach(function(ct) {
        var ctLabel = window.formatClassLabel ? window.formatClassLabel(ct.class) : ((ct.class && ct.class.startsWith('Class ')) ? ct.class : ('Class ' + (ct.class || '')));
        html += '<span class="badge" style="background: rgba(245, 158, 11, 0.15); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.3); font-weight: 600; padding: 6px 12px; font-size: 13px;"><span class="material-icons-round" style="font-size: 14px; vertical-align: middle; margin-right: 4px;">workspace_premium</span>Class Teacher of ' + ctLabel + '-' + ct.section + '</span>';
      });
      html += '</div></div>';
    }

    if (teacher.subjectTeacherOf && teacher.subjectTeacherOf.length > 0) {
      html += '<div class="detail-section"><h4><span class="material-icons-round">menu_book</span> Subjects Taught per Class</h4>';
      html += '<div class="table-container" style="margin-top: 6px;"><table class="data-table" style="font-size: 13px; width: 100%;"><thead><tr><th style="padding: 8px 12px;">Class & Section</th><th style="padding: 8px 12px;">Subject</th></tr></thead><tbody>';
      teacher.subjectTeacherOf.forEach(function(st) {
        var stCls = window.formatClassLabel ? window.formatClassLabel(st.class) : ((st.class && st.class.startsWith('Class ')) ? st.class : ('Class ' + (st.class || '')));
        html += '<tr><td style="padding: 8px 12px;"><strong>' + stCls + '-' + (st.section || '') + '</strong></td><td style="padding: 8px 12px;"><span class="badge badge-info">' + (st.subject || '') + '</span></td></tr>';
      });
      html += '</tbody></table></div></div>';
    }

    if (SchoolApp.isAdmin()) {
      html += '<div class="detail-section"><h4><span class="material-icons-round">vpn_key</span> Login Credentials</h4><div class="detail-grid">';
      html += '<div class="detail-item full-width" style="grid-column: span 2; background: rgba(37,99,235,0.08); padding: 10px; border-radius: 8px; border: 1px solid rgba(37,99,235,0.15);"><span class="detail-item-label" style="color: var(--accent-secondary); font-weight: 700;">Login Email (used to sign in)</span><span class="detail-item-value" style="font-weight: 700; color: var(--text-primary); font-size: 14px;">' + teacher.email + '</span></div>';
      html += '<div class="detail-item"><span class="detail-item-label">Password</span><span class="detail-item-value" style="font-family:monospace">••••••••</span></div>';
      html += '</div></div>';
    }

    SchoolApp.showModal('Teacher Details', html, '<button class="btn btn-secondary" onclick="SchoolApp.closeModal()">Close</button>');
  }

  function deleteTeacher(id) {
    var teacher = SchoolApp.store.teachers.find(function(t) { return t.id === id; });
    if (!teacher) return;
    SchoolApp.showConfirm('Delete teacher "' + teacher.firstName + ' ' + teacher.lastName + '"? They can be recovered from the Recycle Bin.', async function() {
      if (SchoolApp.store.settings && SchoolApp.store.settings.credentialsIsolated === true) {
        try {
          var idToken = await SchoolApp.getFreshAuthToken();
          if (!idToken) {
            SchoolApp.showToast('Session token unavailable. Please refresh and try again.', 'error');
            return;
          }
          var resp = await fetch('/api/manage-credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              idToken: idToken,
              schoolId: (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default',
              action: 'delete-teacher',
              teacherId: id
            })
          });
          var resData = await resp.json();
          if (!resp.ok) {
            SchoolApp.showToast('Failed to delete teacher: ' + (resData.error || resp.statusText), 'error');
            return;
          }

          var cleanTeacher = Object.assign({}, teacher);
          delete cleanTeacher.password;
          delete cleanTeacher.passwordHash;
          SchoolApp.moveToTrash('teacher', teacher.id, teacher.firstName + ' ' + teacher.lastName, teacher.subject, cleanTeacher);
          SchoolApp.store.teachers = SchoolApp.store.teachers.filter(function(t) { return t.id !== id; });
          SchoolApp.showToast('Teacher moved to Recycle Bin.', 'success');
          render();
        } catch (err) {
          console.error('[Teachers] Server delete teacher failed:', err);
          SchoolApp.showToast('Failed to delete teacher: ' + (err.message || err), 'error');
        }
      } else {
        SchoolApp.moveToTrash('teacher', teacher.id, teacher.firstName + ' ' + teacher.lastName, teacher.subject, teacher);
        SchoolApp.store.teachers = SchoolApp.store.teachers.filter(function(t) { return t.id !== id; });
        SchoolApp.save();
        SchoolApp.getFreshAuthToken().then(function(tok) {
          if (!tok) return;
          fetch('/api/manage-credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: tok, schoolId: (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default', action: 'revoke-teacher-access', teacherId: id })
          }).catch(function() {});
        }).catch(function() {});
        SchoolApp.showToast('Teacher moved to Recycle Bin.', 'success');
        render();
      }
    });
  }

  function exportTeachers() {
    var columns = [
      { header: 'First Name', key: 'firstName' },
      { header: 'Last Name', key: 'lastName' },
      { header: 'Email', key: 'email' },
      { header: 'Phone', key: 'phone' },
      { header: 'Subject', key: 'subject' },
      { header: 'Qualification', key: 'qualification' },
      { header: 'Assigned Classes', key: 'assignedClasses', transform: function(val) {
        return (val || []).map(function(c) { return c.class + '-' + c.section; }).join(', ');
      }},
      { header: 'Joining Date', key: 'joiningDate' },
      { header: 'Status', key: 'status' }
    ];
    var dateStr = new Date().toISOString().split('T')[0];
    SchoolApp.utils.exportToExcel(getFilteredTeachers(), columns, 'teachers_export_' + dateStr + '.xlsx');
  }

  // =========================================================================
  // BULK IMPORT FROM EXCEL
  // =========================================================================

  var TEACHER_IMPORT_MAX_ROWS = 200;
  var TEACHER_IMPORT_BATCH_SIZE = 10;

  function sanitizeTeacherHeader(h) {
    return String(h || '')
      .trim()
      .toLowerCase()
      .replace(/\(optional\)/g, '')
      .replace(/\(required\)/g, '')
      .replace(/\(mandatory\)/g, '')
      .replace(/\(10 digits\)/g, '')
      .replace(/\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseTeacherFlexibleDate(val) {
    if (val === undefined || val === null || val === '') return { value: new Date().toISOString().split('T')[0], valid: true };
    function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
    function toISO(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }

    if (val instanceof Date && !isNaN(val.getTime())) {
      return { value: toISO(val), valid: true };
    }
    if (typeof val === 'number' && isFinite(val) && val > 20000 && val < 70000) {
      var fromSerial = new Date(Date.UTC(1899, 11, 30) + val * 86400000);
      if (!isNaN(fromSerial.getTime())) return { value: toISO(fromSerial), valid: true };
    }
    var str = String(val).trim();
    if (!str) return { value: new Date().toISOString().split('T')[0], valid: true };

    var iso = str.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
    if (iso) {
      var m1 = parseInt(iso[2], 10), d1 = parseInt(iso[3], 10);
      if (m1 >= 1 && m1 <= 12 && d1 >= 1 && d1 <= 31) {
        return { value: iso[1] + '-' + pad2(m1) + '-' + pad2(d1), valid: true };
      }
    }
    var dmy = str.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
    if (dmy) {
      var d2 = parseInt(dmy[1], 10), m2 = parseInt(dmy[2], 10);
      if (m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) {
        return { value: dmy[3] + '-' + pad2(m2) + '-' + pad2(d2), valid: true };
      }
    }
    return { value: new Date().toISOString().split('T')[0], valid: false, raw: str };
  }

  function normalizeTeacherTenDigitPhone(rawPhone) {
    if (rawPhone === undefined || rawPhone === null) return '';
    var cleaned = String(rawPhone).replace(/[\s\-()]/g, '');
    return /^\d{10}$/.test(cleaned) ? cleaned : '';
  }

  function normalizeTeacherSubject(rawSub, schoolSubjects) {
    var clean = String(rawSub || '').trim();
    if (!clean) return { value: '', matched: true };
    var subs = Array.isArray(schoolSubjects) ? schoolSubjects : [];
    var findInSchool = function(candidate) {
      var target = String(candidate).trim().toLowerCase();
      return subs.find(function(s) { return String(s).trim().toLowerCase() === target; }) || null;
    };

    var direct = findInSchool(clean);
    if (direct) return { value: direct, matched: true };

    var SHORTHAND_MAP = {
      'maths': ['Mathematics', 'Maths'],
      'math': ['Mathematics', 'Maths'],
      'sst': ['Social Science', 'Social Studies'],
      's.st': ['Social Science', 'Social Studies'],
      's.st.': ['Social Science', 'Social Studies'],
      'social studies': ['Social Science', 'Social Studies'],
      'social science': ['Social Science', 'Social Studies'],
      'computer': ['Computer Science', 'Computer'],
      'comp': ['Computer Science', 'Computer'],
      'cs': ['Computer Science'],
      'evs': ['EVS', 'Environmental Studies'],
      'drawing': ['Art', 'Drawing'],
      'art': ['Art', 'Drawing'],
      'eng': ['English'],
      'sci': ['Science'],
      'hin': ['Hindi']
    };

    var aliases = SHORTHAND_MAP[clean.toLowerCase()];
    if (aliases) {
      for (var i = 0; i < aliases.length; i++) {
        var found = findInSchool(aliases[i]);
        if (found) return { value: found, matched: true };
      }
    }
    return { value: clean, matched: false };
  }

  function getConfiguredSectionsForClass(clsName, rawSections) {
    if (Array.isArray(rawSections)) {
      return rawSections.length > 0 ? rawSections.map(function(s) { return String(s).trim(); }).filter(Boolean) : ['A'];
    }
    if (rawSections && typeof rawSections === 'object') {
      var arr = rawSections[clsName];
      if (!arr) {
        var key = Object.keys(rawSections).find(function(k) { return k.toLowerCase().trim() === String(clsName).toLowerCase().trim(); });
        arr = key ? rawSections[key] : null;
      }
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map(function(s) { return String(s).trim(); }).filter(Boolean);
      }
    }
    return ['A'];
  }

  function resolveConfiguredClass(rawClass, configuredClasses) {
    var clean = String(rawClass || '').trim();
    if (!clean || !Array.isArray(configuredClasses) || configuredClasses.length === 0) return null;
    var strClasses = configuredClasses.map(function(c) { return String(c).trim(); });

    var exact = strClasses.find(function(c) { return c.toLowerCase() === clean.toLowerCase(); });
    if (exact) return exact;

    var stripped = clean.replace(/^class\s*/i, '').replace(/^std\.?\s*/i, '').replace(/^grade\s*/i, '').trim();
    var strippedMatch = strClasses.find(function(c) { return c.toLowerCase() === stripped.toLowerCase(); });
    if (strippedMatch) return strippedMatch;

    var withPrefix = 'Class ' + stripped;
    var prefixMatch = strClasses.find(function(c) { return c.toLowerCase() === withPrefix.toLowerCase(); });
    if (prefixMatch) return prefixMatch;

    var ROMAN = { i:'1', ii:'2', iii:'3', iv:'4', v:'5', vi:'6', vii:'7', viii:'8', ix:'9', x:'10', xi:'11', xii:'12' };
    var arabic = ROMAN[stripped.toLowerCase()];
    if (arabic) {
      var rMatch = strClasses.find(function(c) { return c.toLowerCase() === ('class ' + arabic) || c.toLowerCase() === arabic; });
      if (rMatch) return rMatch;
    }
    return null;
  }

  function resolveClassAndSections(rawToken, configuredClasses, rawSections, requireExplicitSection) {
    var token = String(rawToken || '').trim();
    if (!token) return { ok: false, reason: 'Empty class specification' };

    // 1. Check if token itself resolves directly as a configured class (e.g. "Pre-Nursery", "Class 5")
    var directClass = resolveConfiguredClass(token, configuredClasses);
    if (directClass && !requireExplicitSection) {
      return { ok: true, className: directClass, sections: getConfiguredSectionsForClass(directClass, rawSections) };
    }

    // 2. Try splitting Class-Section (e.g. "Class 2-A", "2-A", "Nursery-B", "Class 2 A")
    var splitMatch = token.match(/^(.+?)\s*[-\/\s]\s*([A-Za-z0-9]{1,3})$/);
    if (splitMatch) {
      var clsPart = resolveConfiguredClass(splitMatch[1].trim(), configuredClasses);
      var secPart = splitMatch[2].trim();
      if (clsPart) {
        var allowedSecs = getConfiguredSectionsForClass(clsPart, rawSections);
        var matchedSec = allowedSecs.find(function(s) { return s.toLowerCase() === secPart.toLowerCase(); });
        if (matchedSec) {
          return { ok: true, className: clsPart, sections: [matchedSec] };
        }
        return { ok: false, reason: 'Section "' + secPart + '" not found in ' + clsPart };
      }
    }

    if (directClass) {
      return { ok: true, className: directClass, sections: getConfiguredSectionsForClass(directClass, rawSections) };
    }
    return { ok: false, reason: 'Class not found in settings: "' + token + '"' };
  }

  function buildTemplateWorkbook(settings) {
    settings = settings || (SchoolApp.store && SchoolApp.store.settings) || {};
    var classes = (settings.classes && settings.classes.length > 0) ? settings.classes : ['Class 1', 'Class 2'];
    var rawSections = settings.sections || ['A'];
    var schoolSubjects = getSubjects();
    var defs = (settings.customFieldDefinitions && settings.customFieldDefinitions.teacher) || [];
    var activeDefs = defs.filter(function(d) { return d && d.status !== 'archived'; })
                         .sort(function(a, b) { return (a.order || 0) - (b.order || 0); });

    var cls1 = String(classes[0] || 'Class 1');
    var cls2 = String(classes[1] || cls1);
    var sec1 = getConfiguredSectionsForClass(cls1, rawSections)[0] || 'A';
    var sub1 = String(schoolSubjects[0] || 'English');
    var sub2 = String(schoolSubjects[1] || sub1);
    var sampleMapping = (cls2 !== cls1)
      ? (cls1 + ': ' + sub1 + ', ' + sub2 + ' | ' + cls2 + ': ' + sub1)
      : (cls1 + ': ' + sub1 + ', ' + sub2);

    var headers = [
      'First Name*',
      'Last Name',
      'Email*',
      'Phone*',
      'Subjects',
      'Qualification*',
      'Class-Subject Mapping',
      'Class Teacher Of',
      'Joining Date',
      'Status'
    ];
    activeDefs.forEach(function(d) {
      headers.push(d.label + (d.required ? '*' : ''));
    });

    var exampleRow = [
      'Anjali',
      'Verma',
      'anjali.verma@example.com',
      '9876543210',
      sub1 + ', ' + sub2,
      'M.Sc, B.Ed',
      sampleMapping,
      cls1 + '-' + sec1,
      '01-04-2026',
      'Active'
    ];
    activeDefs.forEach(function() { exampleRow.push(''); });

    var wsTeachers = XLSX.utils.aoa_to_sheet([headers, exampleRow]);
    wsTeachers['!cols'] = headers.map(function(h) { return { wch: Math.max(String(h).length + 4, 22) }; });

    var instrRows = [
      ['Pitthu Teacher Bulk Import — Instructions'],
      [''],
      ['Column', 'Required', 'Format / Rules'],
      ['First Name*', 'Yes', 'Teacher first name'],
      ['Last Name', 'No', 'Teacher last name'],
      ['Email*', 'Yes', 'Valid unique email (used as login username)'],
      ['Phone*', 'Yes', '10-digit mobile number (unique per school)'],
      ['Subjects', 'No', 'Comma-separated subjects, e.g. ' + sub1 + ', ' + sub2],
      ['Qualification*', 'Yes', 'e.g. M.Sc, B.Ed'],
      ['Class-Subject Mapping', 'No', 'Format: "' + cls1 + ': ' + sub1 + ', ' + sub2 + ' | ' + cls2 + ': ' + sub1 + '"'],
      ['Class Teacher Of', 'No', 'Format: "' + cls1 + '-' + sec1 + '" (skipped if slot is already taken)'],
      ['Joining Date', 'No', 'DD-MM-YYYY (or YYYY-MM-DD); defaults to today if blank'],
      ['Status', 'No', 'Active or Inactive (defaults to Active)'],
      ['Password', 'Auto', 'Generated securely on the server per teacher — download the Login Sheet after import'],
      ['Limits', 'Note', 'Max 200 rows per file. Existing teachers are never modified or deleted.'],
      ['Subject Shorthands', 'Note', 'Maths -> Mathematics, SST -> Social Science, Computer -> Computer Science, EVS -> EVS, Drawing -> Art'],
      [''],
      ['Configured Classes & Sections (This School)'],
      ['Class Name', 'Sections']
    ];
    classes.forEach(function(c) {
      instrRows.push([String(c), getConfiguredSectionsForClass(String(c), rawSections).join(', ')]);
    });
    instrRows.push(['']);
    instrRows.push(['Configured Subjects (This School)']);
    schoolSubjects.forEach(function(s) {
      instrRows.push([String(s)]);
    });
    if (activeDefs.length > 0) {
      instrRows.push(['']);
      instrRows.push(['Teacher Custom Fields']);
      activeDefs.forEach(function(d) {
        instrRows.push([d.label, d.required ? 'Required' : 'Optional', d.type || 'text']);
      });
    }

    var wsInstr = XLSX.utils.aoa_to_sheet(instrRows);
    wsInstr['!cols'] = [{ wch: 28 }, { wch: 20 }, { wch: 64 }];

    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsTeachers, 'Teachers');
    XLSX.utils.book_append_sheet(wb, wsInstr, 'Instructions');
    return wb;
  }

  function downloadTeacherTemplate() {
    if (typeof XLSX === 'undefined') {
      SchoolApp.showToast('Excel library is not loaded. Cannot build template.', 'error');
      return;
    }
    var wb = buildTemplateWorkbook(SchoolApp.store && SchoolApp.store.settings);
    XLSX.writeFile(wb, 'teacher_import_template.xlsx');
    SchoolApp.showToast('Teacher import template downloaded.', 'success');
  }

  function evaluateTeacherImportRows(rawRows, settings, existingTeachers) {
    settings = settings || (SchoolApp.store && SchoolApp.store.settings) || {};
    existingTeachers = Array.isArray(existingTeachers) ? existingTeachers : ((SchoolApp.store && SchoolApp.store.teachers) || []);
    var configuredClasses = settings.classes || [];
    var rawSections = settings.sections || ['A'];
    var schoolSubjects = getSubjects();
    var defs = (settings.customFieldDefinitions && settings.customFieldDefinitions.teacher) || [];
    var activeDefs = defs.filter(function(d) { return d && d.status !== 'archived'; });

    var existingEmails = new Set();
    var existingPhones = new Set();
    var existingCTSlots = new Map();
    existingTeachers.forEach(function(t) {
      if (!t) return;
      if (t.email) existingEmails.add(String(t.email).trim().toLowerCase());
      var p10 = normalizeTeacherTenDigitPhone(t.phone);
      if (p10) existingPhones.add(p10);
      (t.classTeacherOf || []).forEach(function(ct) {
        if (ct && ct.class) {
          var slotKey = String(ct.class).trim().toLowerCase() + '::' + String(ct.section || 'A').trim().toLowerCase();
          existingCTSlots.set(slotKey, ((t.firstName || '') + ' ' + (t.lastName || '')).trim() || t.email || 'Existing teacher');
        }
      });
    });

    var seenFileEmails = new Set();
    var seenFilePhones = new Set();
    var seenFileCTSlots = new Map();
    var emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    var evaluatedRows = [];
    var importableRows = [];
    var readyCount = 0;
    var warningCount = 0;
    var errorCount = 0;

    (rawRows || []).forEach(function(row, idx) {
      var rowNumber = idx + 2; // 1-based sheet row assuming header at row 1
      var normMap = {};
      Object.keys(row || {}).forEach(function(k) {
        normMap[sanitizeTeacherHeader(k)] = row[k];
      });
      var pick = function(keys) {
        for (var i = 0; i < keys.length; i++) {
          if (normMap[keys[i]] !== undefined && String(normMap[keys[i]]).trim() !== '') {
            return String(normMap[keys[i]]).trim();
          }
        }
        return '';
      };

      var firstName = pick(['first name', 'firstname']);
      var lastName = pick(['last name', 'lastname']);
      var email = pick(['email', 'email address', 'login email']);
      var normEmail = email.toLowerCase();
      var rawPhone = pick(['phone', 'phone number', 'mobile']);
      var phone = normalizeTeacherTenDigitPhone(rawPhone);
      var rawSubjects = pick(['subjects', 'subject', 'subjects taught']);
      var qualification = pick(['qualification', 'qualifications']);
      var rawMapping = pick(['class-subject mapping', 'class subject mapping', 'mapping']);
      var rawClassTeacherOf = pick(['class teacher of', 'class teacher']);
      var rawJoiningDate = normMap['joining date'] !== undefined ? normMap['joining date'] : (normMap['joiningdate'] !== undefined ? normMap['joiningdate'] : '');
      var rawStatus = pick(['status']);

      var errors = [];
      var warnings = [];

      if (!firstName) errors.push('Missing required First Name');
      if (!email) errors.push('Missing required Email');
      else if (!emailRegex.test(email)) errors.push('Invalid email "' + email + '"');
      else if (existingEmails.has(normEmail)) errors.push('Email "' + email + '" already exists in this school');
      else if (seenFileEmails.has(normEmail)) errors.push('Duplicate email "' + email + '" inside file');

      if (!rawPhone) errors.push('Missing required Phone');
      else if (!phone) errors.push('Phone "' + rawPhone + '" must be 10 digits');
      else if (existingPhones.has(phone)) errors.push('Phone "' + phone + '" already exists in this school');
      else if (seenFilePhones.has(phone)) errors.push('Duplicate phone "' + phone + '" inside file');

      if (!qualification) errors.push('Missing required Qualification');

      // Custom fields
      var customFieldValues = {};
      activeDefs.forEach(function(def) {
        var val = pick([sanitizeTeacherHeader(def.label), String(def.fieldId || '').toLowerCase()]);
        customFieldValues[def.fieldId] = val;
        if (def.required && !val) errors.push('Missing required custom field "' + def.label + '"');
        if (val) {
          if (def.type === 'phone' && !/^\d{10}$/.test(val.replace(/[\s\-()]/g, ''))) errors.push('Custom field "' + def.label + '" must be 10 digits');
          if (def.type === 'email' && !emailRegex.test(val)) errors.push('Custom field "' + def.label + '" must be a valid email');
        }
      });

      // Normalize Subjects column
      var subjectSet = new Set();
      if (rawSubjects) {
        rawSubjects.split(',').forEach(function(part) {
          var s = part.trim();
          if (!s) return;
          var ns = normalizeTeacherSubject(s, schoolSubjects);
          subjectSet.add(ns.value);
          if (!ns.matched) warnings.push('Unknown subject kept as given: "' + s + '"');
        });
      }

      // Normalize Class-Subject Mapping ("Class 5: English, Maths | Class 6: English")
      var assignedClassesMap = new Map();
      var subjectTeacherOf = [];
      if (rawMapping) {
        rawMapping.split('|').forEach(function(segment) {
          var seg = segment.trim();
          if (!seg) return;
          var colonIdx = seg.indexOf(':');
          var clsToken = colonIdx !== -1 ? seg.slice(0, colonIdx).trim() : seg;
          var subsToken = colonIdx !== -1 ? seg.slice(colonIdx + 1).trim() : '';

          var resolved = resolveClassAndSections(clsToken, configuredClasses, rawSections, false);
          if (!resolved.ok) {
            warnings.push(resolved.reason + ' (mapping skipped)');
            return;
          }
          resolved.sections.forEach(function(sec) {
            assignedClassesMap.set(resolved.className + '::' + sec, { class: resolved.className, section: sec });
          });

          if (subsToken) {
            subsToken.split(',').forEach(function(subRaw) {
              var s = subRaw.trim();
              if (!s) return;
              var ns = normalizeTeacherSubject(s, schoolSubjects);
              subjectSet.add(ns.value);
              if (!ns.matched) warnings.push('Unknown subject kept as given: "' + s + '"');
              resolved.sections.forEach(function(sec) {
                subjectTeacherOf.push({ class: resolved.className, section: sec, subject: ns.value });
              });
            });
          }
        });
      }

      // Normalize Class Teacher Of ("Class 2-A")
      var classTeacherOf = [];
      if (rawClassTeacherOf) {
        rawClassTeacherOf.split(/[,|]/).forEach(function(ctPart) {
          var ctStr = ctPart.trim();
          if (!ctStr) return;
          var resolvedCT = resolveClassAndSections(ctStr, configuredClasses, rawSections, true);
          if (!resolvedCT.ok) {
            warnings.push('Class Teacher "' + ctStr + '": ' + resolvedCT.reason + ' (skipped)');
            return;
          }
          resolvedCT.sections.forEach(function(sec) {
            var slotKey = resolvedCT.className.toLowerCase() + '::' + sec.toLowerCase();
            if (existingCTSlots.has(slotKey)) {
              warnings.push('Class Teacher slot already taken for ' + resolvedCT.className + '-' + sec + ' by ' + existingCTSlots.get(slotKey) + ' (skipped)');
              return;
            }
            if (seenFileCTSlots.has(slotKey)) {
              warnings.push('Class Teacher slot already assigned in file for ' + resolvedCT.className + '-' + sec + ' (skipped)');
              return;
            }
            if (errors.length === 0) seenFileCTSlots.set(slotKey, firstName + (lastName ? ' ' + lastName : ''));
            classTeacherOf.push({ class: resolvedCT.className, section: sec });
            assignedClassesMap.set(resolvedCT.className + '::' + sec, { class: resolvedCT.className, section: sec });
          });
        });
      }

      // Deduplicate warnings cleanly
      warnings = Array.from(new Set(warnings));

      var parsedDate = parseTeacherFlexibleDate(rawJoiningDate);
      if (!parsedDate.valid) warnings.push('Invalid Joining Date "' + parsedDate.raw + '" — defaulted to today');

      var statusNorm = 'Active';
      if (rawStatus) {
        if (rawStatus.toLowerCase() === 'active') statusNorm = 'Active';
        else if (rawStatus.toLowerCase() === 'inactive') statusNorm = 'Inactive';
        else warnings.push('Unknown Status "' + rawStatus + '" — defaulted to Active');
      }

      if (errors.length === 0) {
        if (normEmail) seenFileEmails.add(normEmail);
        if (phone) seenFilePhones.add(phone);
      }

      var rowStatus = errors.length > 0 ? 'error' : (warnings.length > 0 ? 'warning' : 'ready');
      if (rowStatus === 'error') errorCount++;
      else if (rowStatus === 'warning') warningCount++;
      else readyCount++;

      var teacherPayload = {
        _rowNumber: rowNumber,
        firstName: firstName,
        lastName: lastName,
        email: email,
        phone: phone || rawPhone,
        subject: Array.from(subjectSet).join(', '),
        qualification: qualification,
        joiningDate: parsedDate.value,
        status: statusNorm,
        assignedClasses: Array.from(assignedClassesMap.values()),
        classTeacherOf: classTeacherOf,
        subjectTeacherOf: subjectTeacherOf,
        customFields: customFieldValues
      };

      var evalEntry = {
        rowNumber: rowNumber,
        name: (firstName + ' ' + lastName).trim() || '(unnamed)',
        email: email,
        phone: phone || rawPhone,
        subjects: teacherPayload.subject,
        mappingSummary: teacherPayload.assignedClasses.map(function(a) { return a.class + '-' + a.section; }).join(', ') || '—',
        classTeacherSummary: teacherPayload.classTeacherOf.map(function(c) { return c.class + '-' + c.section; }).join(', ') || '—',
        status: rowStatus,
        errors: errors,
        warnings: warnings,
        reasonsText: errors.concat(warnings).join('; ') || 'OK',
        payload: teacherPayload
      };

      evaluatedRows.push(evalEntry);
      if (rowStatus !== 'error') {
        importableRows.push(teacherPayload);
      }
    });

    return {
      evaluatedRows: evaluatedRows,
      importableRows: importableRows,
      readyCount: readyCount,
      warningCount: warningCount,
      errorCount: errorCount,
      totalRows: evaluatedRows.length
    };
  }

  function downloadErrorReport(evalResult) {
    if (typeof XLSX === 'undefined') return;
    var issueRows = (evalResult.evaluatedRows || []).filter(function(r) { return r.status !== 'ready'; });
    if (issueRows.length === 0) {
      SchoolApp.showToast('No errors or warnings to download.', 'info');
      return;
    }
    var exportData = issueRows.map(function(r) {
      return {
        rowNumber: r.rowNumber,
        name: r.name,
        email: r.email,
        phone: r.phone,
        status: r.status === 'error' ? 'Error (Skipped)' : 'Warning (Imported)',
        reasons: r.reasonsText
      };
    });
    var cols = [
      { header: 'Row #', key: 'rowNumber' },
      { header: 'Name', key: 'name' },
      { header: 'Email', key: 'email' },
      { header: 'Phone', key: 'phone' },
      { header: 'Status', key: 'status' },
      { header: 'Details', key: 'reasons' }
    ];
    SchoolApp.utils.exportToExcel(exportData, cols, 'teacher_import_errors_' + new Date().toISOString().split('T')[0] + '.xlsx');
  }

  function downloadLoginSheet(createdList) {
    if (typeof XLSX === 'undefined' || !Array.isArray(createdList) || createdList.length === 0) return;
    var rows = createdList.map(function(c) {
      return {
        name: c.name,
        username: c.username,
        tempPassword: c.tempPassword
      };
    });
    var cols = [
      { header: 'Name', key: 'name' },
      { header: 'Username', key: 'username' },
      { header: 'Temporary Password', key: 'tempPassword' }
    ];
    SchoolApp.utils.exportToExcel(rows, cols, 'teacher_login_sheet_' + new Date().toISOString().split('T')[0] + '.xlsx');
  }

  async function executeTeacherImportBatches(evalResult, progressCallback) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      SchoolApp.showToast('No internet — import needs a connection. Nothing was saved.', 'error');
      return { blockedOffline: true };
    }
    var rowsToImport = (evalResult && evalResult.importableRows) ? evalResult.importableRows : [];
    if (rowsToImport.length === 0) return { created: [], skipped: [], failed: [] };

    var schoolId = (SchoolApp.store && SchoolApp.store.currentSchoolId) || 'default';
    var isImpersonating = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true');
    if (isImpersonating || !SchoolApp.isAdmin()) {
      SchoolApp.showToast('Only an active school admin can import teachers.', 'error');
      return { unauthorized: true };
    }

    var idToken = await SchoolApp.getFreshAuthToken();
    var allCreated = [];
    var allSkipped = [];
    var allFailed = [];
    var customFieldQueue = [];
    var totalBatches = Math.ceil(rowsToImport.length / TEACHER_IMPORT_BATCH_SIZE);

    for (var b = 0; b < totalBatches; b++) {
      var slice = rowsToImport.slice(b * TEACHER_IMPORT_BATCH_SIZE, (b + 1) * TEACHER_IMPORT_BATCH_SIZE);
      if (progressCallback) progressCallback(b + 1, totalBatches, allCreated.length + allSkipped.length + allFailed.length, rowsToImport.length);

      try {
        var batchPayload = slice.map(function(item) {
          var copy = Object.assign({}, item);
          delete copy.customFields;
          return copy;
        });

        var resp = await fetch('/api/manage-credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idToken: idToken,
            schoolId: schoolId,
            action: 'bulk-add-teachers',
            isImpersonating: isImpersonating,
            teachers: batchPayload
          })
        });
        var data = await resp.json().catch(function() { return {}; });
        if (!resp.ok || !data.success) {
          var batchErrMsg = (data && data.error) ? data.error : ('HTTP ' + resp.status);
          slice.forEach(function(item) {
            allFailed.push({ rowNumber: item._rowNumber, email: item.email, name: (item.firstName + ' ' + item.lastName).trim(), reason: batchErrMsg });
          });
          continue;
        }

        var createdItems = Array.isArray(data.created) ? data.created : [];
        createdItems.forEach(function(ci) {
          allCreated.push(ci);
          if (ci && ci.teacher) {
            if (!SchoolApp.store.teachers) SchoolApp.store.teachers = [];
            var existIdx = SchoolApp.store.teachers.findIndex(function(t) { return t && t.id === ci.teacher.id; });
            if (existIdx === -1) {
              SchoolApp.store.teachers.push(ci.teacher);
            } else {
              SchoolApp.store.teachers[existIdx] = ci.teacher;
            }
            var origItem = slice.find(function(s) { return s._rowNumber === ci.rowNumber; });
            if (origItem && origItem.customFields && Object.values(origItem.customFields).some(Boolean)) {
              customFieldQueue.push({ teacher: ci.teacher, customFields: origItem.customFields });
            }
          }
        });
        if (Array.isArray(data.skipped)) allSkipped = allSkipped.concat(data.skipped);
        if (Array.isArray(data.failed)) allFailed = allFailed.concat(data.failed);
      } catch (batchErr) {
        slice.forEach(function(item) {
          allFailed.push({ rowNumber: item._rowNumber, email: item.email, name: (item.firstName + ' ' + item.lastName).trim(), reason: batchErr.message || 'Network error' });
        });
      }
    }

    if (progressCallback) progressCallback(totalBatches, totalBatches, rowsToImport.length, rowsToImport.length);

    // Persist optional custom field profiles cleanly if populated
    for (var cfIdx = 0; cfIdx < customFieldQueue.length; cfIdx++) {
      try {
        await TeacherProfileService.saveTeacherWithProfile(
          schoolId,
          customFieldQueue[cfIdx].teacher,
          customFieldQueue[cfIdx].customFields,
          null
        );
      } catch (cfErr) {
        console.warn('[Teacher Import] Custom field profile save warning:', cfErr);
      }
    }

    // Write one audit/activity entry and serialize through SchoolApp.save (v2 + legacy compatible)
    if (allCreated.length > 0) {
      if (Array.isArray(SchoolApp.store.teachers)) {
        var seenTeacherIds = new Set();
        SchoolApp.store.teachers = SchoolApp.store.teachers.filter(function(t) {
          if (!t || !t.id) return false;
          if (seenTeacherIds.has(t.id)) return false;
          seenTeacherIds.add(t.id);
          return true;
        });
      }
      var adminLabel = (SchoolApp.currentUser && (SchoolApp.currentUser.email || SchoolApp.currentUser.username || SchoolApp.currentUser.firstName)) || 'Admin';
      var auditMsg = 'Bulk import: ' + allCreated.length + ' teachers by ' + adminLabel;
      var auditNotif = {
        id: SchoolApp.generateId(),
        message: auditMsg,
        type: 'success',
        category: 'teacher_import',
        timestamp: new Date().toISOString(),
        read: false
      };
      if (!Array.isArray(SchoolApp.store.notifications)) SchoolApp.store.notifications = [];
      SchoolApp.store.notifications.unshift(auditNotif);
      if (SchoolApp.store.notifications.length > 50) {
        SchoolApp.store.notifications = SchoolApp.store.notifications.slice(0, 50);
      }
      if (typeof SchoolApp.updateNotificationBadge === 'function') SchoolApp.updateNotificationBadge();
      try {
        var writeAuditFn = async function() {
          var fs = window.firestore;
          var db = (typeof SchoolApp.getDb === 'function') ? SchoolApp.getDb() : window.db;
          if (!fs || !db) return;
          var isV2 = (typeof SchoolApp.isStorageVersion2 === 'function') && SchoolApp.isStorageVersion2(schoolId);
          if (isV2 && typeof fs.setDoc === 'function') {
            var notifRef = fs.doc(db, 'tenant_data', schoolId, 'notifications', auditNotif.id);
            await fs.setDoc(notifRef, auditNotif, { merge: true });
            if (SchoolApp._serverNotificationsMap && typeof SchoolApp._serverNotificationsMap.set === 'function') {
              SchoolApp._serverNotificationsMap.set(auditNotif.id, JSON.parse(JSON.stringify(auditNotif)));
            }
          } else if (typeof fs.updateDoc === 'function') {
            var rootRef = fs.doc(db, 'tenant_data', schoolId);
            await fs.updateDoc(rootRef, { notifications: JSON.parse(JSON.stringify(SchoolApp.store.notifications)) });
          }
        };
        // Serialize with SchoolApp.save queue without touching students/fees/attendance/settings
        if (SchoolApp._saveQueue && typeof SchoolApp._saveQueue.then === 'function') {
          SchoolApp._pendingSaveCount = (SchoolApp._pendingSaveCount || 0) + 1;
          var queuedAudit = SchoolApp._saveQueue.then(writeAuditFn, writeAuditFn).finally(function() {
            SchoolApp._pendingSaveCount = Math.max(0, (SchoolApp._pendingSaveCount || 1) - 1);
          });
          SchoolApp._saveQueue = queuedAudit.catch(function() {});
          await queuedAudit;
        } else {
          await writeAuditFn();
        }
      } catch (saveErr) {
        console.warn('[Teacher Import] Post-import audit save warning:', saveErr);
      }
    }

    render();
    return { created: allCreated, skipped: allSkipped, failed: allFailed };
  }

  function showTeacherImportResultModal(result, clientSkippedCount) {
    var created = result.created || [];
    var skipped = result.skipped || [];
    var failed = result.failed || [];
    var totalSkipped = (clientSkippedCount || 0) + skipped.length;

    var html = '<div id="teacher-import-result-panel" style="display:flex; flex-direction:column; gap:14px;">';
    html += '<div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:10px;">';
    html += '  <div style="background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.3); border-radius:8px; padding:12px; text-align:center;"><div style="font-size:22px; font-weight:700; color:#10B981;">' + created.length + '</div><div style="font-size:12px; color:var(--text-secondary);">Created</div></div>';
    html += '  <div style="background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.3); border-radius:8px; padding:12px; text-align:center;"><div style="font-size:22px; font-weight:700; color:#F59E0B;">' + totalSkipped + '</div><div style="font-size:12px; color:var(--text-secondary);">Skipped</div></div>';
    html += '  <div style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.3); border-radius:8px; padding:12px; text-align:center;"><div style="font-size:22px; font-weight:700; color:#EF4444;">' + failed.length + '</div><div style="font-size:12px; color:var(--text-secondary);">Failed</div></div>';
    html += '</div>';

    if (created.length > 0) {
      html += '<div style="background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.35); border-radius:8px; padding:10px 14px; font-size:13px; color:#F59E0B; display:flex; align-items:center; gap:8px;">';
      html += '  <span class="material-icons-round" style="font-size:18px;">lock</span>';
      html += '  <span><strong>Security Notice:</strong> Share each password privately. Ask teachers to change it after first login. Temporary passwords are shown here once and cannot be retrieved later.</span>';
      html += '</div>';

      html += '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">';
      html += '  <strong style="font-size:13px;">Generated Login Credentials (' + created.length + ')</strong>';
      html += '  <button type="button" class="btn btn-primary btn-sm" id="teacher-download-logins-btn"><span class="material-icons-round" style="font-size:16px;">download</span> Download Login Sheet (.xlsx)</button>';
      html += '</div>';

      html += '<div class="table-container" style="max-height:240px; overflow-y:auto;"><table class="data-table" style="font-size:12px; width:100%;"><thead><tr><th>Name</th><th>Username (Email)</th><th>Temporary Password</th></tr></thead><tbody>';
      created.forEach(function(c, i) {
        html += '<tr>';
        html += '<td>' + SchoolApp.escapeHTML(c.name) + '</td>';
        html += '<td><code>' + SchoolApp.escapeHTML(c.username) + '</code></td>';
        html += '<td><span class="import-pwd-mask" data-idx="' + i + '" style="font-family:monospace; filter:blur(4px); cursor:pointer;" title="Click to reveal">' + SchoolApp.escapeHTML(c.tempPassword) + '</span></td>';
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    }

    var issues = skipped.concat(failed);
    if (issues.length > 0) {
      html += '<div style="border:1px solid var(--border-color); border-radius:8px; padding:10px; max-height:150px; overflow-y:auto;">';
      html += '<div style="font-weight:600; font-size:12px; margin-bottom:6px; color:#EF4444;">Server Skipped / Failed Rows:</div>';
      issues.forEach(function(it) {
        html += '<div style="font-size:12px; color:var(--text-secondary); margin-bottom:3px;">Row ' + (it.rowNumber || '?') + ' (' + SchoolApp.escapeHTML(it.email || it.name || '') + '): ' + SchoolApp.escapeHTML(it.reason || 'Error') + '</div>';
      });
      html += '</div>';
    }

    html += '</div>';
    var footerHTML = '<button type="button" class="btn btn-secondary" onclick="SchoolApp.closeModal()">Close</button>';
    SchoolApp.showModal('Teacher Import Complete', html, footerHTML);

    var dlBtn = document.getElementById('teacher-download-logins-btn');
    if (dlBtn) {
      dlBtn.addEventListener('click', function() { downloadLoginSheet(created); });
    }
    document.querySelectorAll('.import-pwd-mask').forEach(function(el) {
      el.addEventListener('click', function() {
        this.style.filter = (this.style.filter === 'none') ? 'blur(4px)' : 'none';
      });
    });
  }

  function showTeacherImportPreviewModal(fileName, evalResult) {
    var html = '<div id="teacher-import-preview-panel" style="display:flex; flex-direction:column; gap:14px;">';
    html += '<div id="teacher-import-summary-line" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 14px; border-radius:8px; background:var(--bg-glass); border:1px solid var(--border-color);">';
    html += '  <span style="font-size:13px;"><strong>' + evalResult.readyCount + ' ready, ' + evalResult.warningCount + ' with warnings, ' + evalResult.errorCount + ' will be skipped</strong> <span style="color:var(--text-muted);">(' + evalResult.totalRows + ' rows parsed from ' + SchoolApp.escapeHTML(fileName) + ')</span></span>';
    if (evalResult.warningCount > 0 || evalResult.errorCount > 0) {
      html += '  <button type="button" class="btn btn-secondary btn-sm" id="teacher-import-error-report-btn"><span class="material-icons-round" style="font-size:16px;">download</span> Download Error Report (.xlsx)</button>';
    }
    html += '</div>';

    html += '<div class="table-container" style="max-height:320px; overflow-y:auto;"><table class="data-table" style="font-size:12px; width:100%;">';
    html += '<thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Phone</th><th>Classes</th><th>Status</th><th>Notes</th></tr></thead><tbody>';
    evalResult.evaluatedRows.forEach(function(r) {
      var badge = r.status === 'ready'
        ? '<span class="badge badge-success">Ready</span>'
        : (r.status === 'warning'
            ? '<span class="badge badge-warning">Warning</span>'
            : '<span class="badge badge-danger">Error (Skip)</span>');
      html += '<tr>';
      html += '<td>' + r.rowNumber + '</td>';
      html += '<td>' + SchoolApp.escapeHTML(r.name) + '</td>';
      html += '<td>' + SchoolApp.escapeHTML(r.email || '—') + '</td>';
      html += '<td>' + SchoolApp.escapeHTML(r.phone || '—') + '</td>';
      html += '<td>' + SchoolApp.escapeHTML(r.mappingSummary) + '</td>';
      html += '<td>' + badge + '</td>';
      html += '<td style="max-width:260px; white-space:normal;">' + SchoolApp.escapeHTML(r.reasonsText) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table></div>';

    html += '<div id="teacher-import-progress-wrap" style="display:none; padding:10px; border:1px solid var(--border-color); border-radius:8px;">';
    html += '  <div id="teacher-import-progress-text" style="font-size:12px; margin-bottom:6px; color:var(--text-secondary);">Preparing import...</div>';
    html += '  <div style="width:100%; height:8px; background:var(--bg-tertiary); border-radius:99px; overflow:hidden;"><div id="teacher-import-progress-bar" style="width:0%; height:100%; background:var(--accent-primary); transition:width 0.2s;"></div></div>';
    html += '</div>';
    html += '</div>';

    var importCount = evalResult.importableRows.length;
    var footerHTML = '<button type="button" class="btn btn-secondary" id="teacher-import-cancel-btn" onclick="SchoolApp.closeModal()">Cancel</button>';
    footerHTML += '<button type="button" class="btn btn-primary" id="teacher-import-confirm-btn"' + (importCount === 0 ? ' disabled' : '') + '><span class="material-icons-round" style="font-size:16px;">check_circle</span> Import ' + importCount + ' teachers</button>';

    SchoolApp.showModal('Import Preview — ' + fileName, html, footerHTML);

    var errBtn = document.getElementById('teacher-import-error-report-btn');
    if (errBtn) {
      errBtn.addEventListener('click', function() { downloadErrorReport(evalResult); });
    }

    var confirmBtn = document.getElementById('teacher-import-confirm-btn');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', async function() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          SchoolApp.showToast('No internet — import needs a connection. Nothing was saved.', 'error');
          return;
        }
        confirmBtn.disabled = true;
        var cancelBtn = document.getElementById('teacher-import-cancel-btn');
        if (cancelBtn) cancelBtn.disabled = true;
        var progWrap = document.getElementById('teacher-import-progress-wrap');
        var progText = document.getElementById('teacher-import-progress-text');
        var progBar = document.getElementById('teacher-import-progress-bar');
        if (progWrap) progWrap.style.display = 'block';

        var res = await executeTeacherImportBatches(evalResult, function(batchIdx, totalBatches, done, total) {
          var pct = total > 0 ? Math.round((done / total) * 100) : 100;
          if (progText) progText.textContent = 'Importing batch ' + batchIdx + ' of ' + totalBatches + ' (' + done + '/' + total + ' processed)...';
          if (progBar) progBar.style.width = pct + '%';
        });

        if (res.blockedOffline || res.unauthorized) {
          confirmBtn.disabled = false;
          if (cancelBtn) cancelBtn.disabled = false;
          if (progWrap) progWrap.style.display = 'none';
          return;
        }
        showTeacherImportResultModal(res, evalResult.errorCount);
      });
    }
  }

  function handleTeacherImportRows(rawRows, fileName) {
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
      SchoolApp.showToast('No teacher rows found in file.', 'warning');
      return;
    }
    if (rawRows.length > TEACHER_IMPORT_MAX_ROWS) {
      SchoolApp.showToast('Maximum ' + TEACHER_IMPORT_MAX_ROWS + ' rows allowed per import (found ' + rawRows.length + '). Please split your file.', 'error');
      return;
    }
    var evalResult = evaluateTeacherImportRows(rawRows, SchoolApp.store && SchoolApp.store.settings, SchoolApp.store && SchoolApp.store.teachers);
    showTeacherImportPreviewModal(fileName || 'teachers.xlsx', evalResult);
  }

  function openTeacherImportModal() {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true') {
      SchoolApp.showToast('View-only mode. Bulk import is disabled during impersonation.', 'warning');
      return;
    }
    if (!SchoolApp.isAdmin()) {
      SchoolApp.showToast('Only a school administrator can import teachers.', 'error');
      return;
    }

    var html = '<div style="display:flex; flex-direction:column; gap:16px;">';
    html += '<p style="margin:0; font-size:13px; color:var(--text-secondary); line-height:1.5;">Upload an <strong>.xlsx</strong> or <strong>.csv</strong> file (max 200 rows) to create new teachers in bulk. Nothing is written until you review the preview and confirm. Existing teachers will never be modified or deleted.</p>';
    html += '<div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">';
    html += '  <button type="button" class="btn btn-secondary btn-sm" id="teacher-import-download-tpl-btn"><span class="material-icons-round" style="font-size:16px;">download</span> Download template (.xlsx)</button>';
    html += '</div>';
    html += '<div style="border:2px dashed var(--border-color); border-radius:10px; padding:22px; text-align:center;">';
    html += '  <input type="file" id="teacher-import-file-input" accept=".xlsx,.xls,.csv" style="max-width:100%;">';
    html += '  <div style="font-size:12px; color:var(--text-muted); margin-top:8px;">Accepted formats: .xlsx, .xls, .csv (max 200 rows)</div>';
    html += '</div>';
    html += '</div>';

    var footerHTML = '<button type="button" class="btn btn-secondary" onclick="SchoolApp.closeModal()">Cancel</button>';
    SchoolApp.showModal('Import Teachers from Excel', html, footerHTML);

    var tplBtn = document.getElementById('teacher-import-download-tpl-btn');
    if (tplBtn) tplBtn.addEventListener('click', downloadTeacherTemplate);

    var fileInput = document.getElementById('teacher-import-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', function() {
        var file = this.files && this.files[0];
        if (!file) return;
        SchoolApp.utils.importFromExcel(file, function(jsonData) {
          handleTeacherImportRows(jsonData, file.name);
        });
      });
    }
  }

  window.TeacherImportUtils = {
    buildTemplateWorkbook: buildTemplateWorkbook,
    downloadTeacherTemplate: downloadTeacherTemplate,
    normalizeTeacherSubject: normalizeTeacherSubject,
    evaluateTeacherImportRows: evaluateTeacherImportRows,
    handleTeacherImportRows: handleTeacherImportRows,
    openTeacherImportModal: openTeacherImportModal,
    executeTeacherImportBatches: executeTeacherImportBatches
  };

  // Register Module
  SchoolApp.registerModule('teachers', {
    init: function() {},
    render: render,
    viewTeacher: viewTeacher
  });

})();
