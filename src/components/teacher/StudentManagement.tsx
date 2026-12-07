'use client';

import React, { useState, useMemo } from 'react';
import { Student, ExamResult, Subject } from '@/types/cbt';
import { useLanguage } from '@/context/LanguageContext';
import { formatStudentGender, resolveStudentSingleClass } from '@/lib/rosterStudents';
import * as XLSX from 'xlsx';
import {
  Users,
  PlusCircle,
  Upload,
  Download,
  FileSpreadsheet,
  Search,
  Trash2,
  Edit2,
  CheckCircle2,
  X,
  FileText,
  Filter,
  Check,
  Award,
  BookOpen
} from 'lucide-react';

interface StudentManagementProps {
  students: Student[];
  results: ExamResult[];
  subjects?: Subject[];
  onAddStudent: (s: Student) => Promise<{ ok: boolean; error?: string }> | void;
  onUpdateStudent: (s: Student) => Promise<{ ok: boolean; error?: string }> | void;
  onDeleteStudent: (studentId: string) => void;
  onBulkInsertStudents: (studentsList: Student[]) => void;
  onBulkDeleteStudents: (studentIds: string[]) => void;
  onViewDossier: (result: ExamResult) => void;
}

export const StudentManagement: React.FC<StudentManagementProps> = ({
  students,
  results,
  subjects = [],
  onAddStudent,
  onUpdateStudent,
  onDeleteStudent,
  onBulkInsertStudents,
  onBulkDeleteStudents,
  onViewDossier
}) => {
  const { language, t } = useLanguage();

  // Tab State
  const [subTab, setSubTab] = useState<'roster' | 'participation'>('roster');

  // Filters & Search (Roster)
  const [classFilter, setClassFilter] = useState<string>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Filters & Search (Partisipasi & Nilai Ujian)
  const [participationSearch, setParticipationSearch] = useState('');
  const [participationSubjectFilter, setParticipationSubjectFilter] = useState<string>('ALL');
  const [participationClassFilter, setParticipationClassFilter] = useState<string>('ALL');

  // Modals State
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);

  // Form Inputs
  const [formNisn, setFormNisn] = useState('');
  const [formName, setFormName] = useState('');
  const [formGender, setFormGender] = useState<'Laki-Laki' | 'Perempuan'>('Laki-Laki');
  const [formClass, setFormClass] = useState('VII.1');
  const [formError, setFormError] = useState('');
  const [isSavingStudent, setIsSavingStudent] = useState(false);

  // Import Modal State
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<Student[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importError, setImportError] = useState('');

  // Daftar Kelas SMPN 58 Palembang
  const classList = useMemo(() => {
    const set = new Set<string>();
    students.forEach(s => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set).sort();
  }, [students]);

  // Filtered Students
  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const matchClass = classFilter === 'all' || s.className === classFilter;
      const matchSearch =
        !localSearch.trim() ||
        s.name.toLowerCase().includes(localSearch.toLowerCase()) ||
        s.nisn.includes(localSearch);
      return matchClass && matchSearch;
    });
  }, [students, classFilter, localSearch]);

  // Daftar Mapel Tersedia pada Tab Partisipasi & Nilai Ujian
  const subjectTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    subjects.forEach(s => {
      if (s?.id) map.set(s.id, s.title);
    });
    results.forEach(r => {
      if (r?.subjectId && r.subjectTitle && !map.has(r.subjectId)) {
        map.set(r.subjectId, r.subjectTitle);
      }
    });
    return map;
  }, [subjects, results]);

  const participationSubjectOptions = useMemo(() => {
    const map = new Map<string, { id: string; title: string; count: number }>();
    subjects.forEach(s => {
      if (s?.id) map.set(s.id, { id: s.id, title: s.title, count: 0 });
    });
    results.forEach(r => {
      if (!r?.subjectId) return;
      const existing = map.get(r.subjectId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(r.subjectId, {
          id: r.subjectId,
          title: r.subjectTitle || 'Paket Ujian',
          count: 1
        });
      }
    });
    return Array.from(map.values());
  }, [subjects, results]);

  // Filter Hasil Partisipasi (Mapel, Kelas, Pencarian)
  const filteredParticipationResults = useMemo(() => {
    const q = participationSearch.trim().toLowerCase();
    return results.filter(r => {
      if (!r || !r.studentName) return false;
      if (participationSubjectFilter !== 'ALL' && r.subjectId !== participationSubjectFilter) return false;
      const resolvedCls = resolveStudentSingleClass(r.studentName, r.className, students) || r.className || '';
      if (participationClassFilter !== 'ALL' && resolvedCls !== participationClassFilter) return false;
      if (!q) return true;
      const subTitle = (r.subjectTitle || subjectTitleMap.get(r.subjectId) || '').toLowerCase();
      return (
        r.studentName.toLowerCase().includes(q) ||
        resolvedCls.toLowerCase().includes(q) ||
        subTitle.includes(q)
      );
    });
  }, [results, students, participationSearch, participationSubjectFilter, participationClassFilter, subjectTitleMap]);

  // Checkbox Selection
  const isAllSelected = filteredStudents.length > 0 && selectedIds.length === filteredStudents.length;

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredStudents.map(s => s.id));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  // Open Add Modal
  const handleOpenAdd = () => {
    setEditingStudent(null);
    setFormNisn('');
    setFormName('');
    setFormGender('Laki-Laki');
    setFormClass(classList[0] || 'VII.1');
    setFormError('');
    setIsFormModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (s: Student) => {
    setEditingStudent(s);
    setFormNisn(s.nisn);
    setFormName(s.name);
    setFormGender(formatStudentGender(s.gender));
    setFormClass(s.className || 'VII.1');
    setFormError('');
    setIsFormModalOpen(true);
  };

  // Buat NISN sementara yang unik jika guru mengosongkan atau mengisi '-', '--', '0', dsb.
  const normalizeStudentNisn = (raw: string): string => {
    const trimmed = raw.trim();
    const isPlaceholder = !trimmed || /^[-–—_.\s0]+$/.test(trimmed);
    if (!isPlaceholder) return trimmed;
    const existing = new Set(students.map(s => s.nisn.trim().toLowerCase()));
    let candidate = `TMP-${Date.now().toString().slice(-6)}`;
    let suffix = 1;
    while (existing.has(candidate.toLowerCase())) {
      candidate = `TMP-${Date.now().toString().slice(-6)}-${suffix++}`;
    }
    return candidate;
  };

  // Save Single Student Form
  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formClass.trim() || isSavingStudent) return;

    const finalNisn = normalizeStudentNisn(formNisn);
    const duplicateLocal = students.find(
      s => s.nisn.trim().toLowerCase() === finalNisn.toLowerCase() && s.id !== editingStudent?.id
    );
    if (duplicateLocal) {
      setFormError(`NISN "${finalNisn}" sudah dipakai oleh ${duplicateLocal.name} (${duplicateLocal.className}). Kosongkan atau isi "-" agar dibuat NISN sementara otomatis.`);
      return;
    }

    setFormError('');
    setIsSavingStudent(true);
    try {
      const result = editingStudent
        ? await onUpdateStudent({
            ...editingStudent,
            nisn: finalNisn,
            name: formName.trim().toUpperCase(),
            gender: formGender,
            className: formClass.trim().toUpperCase()
          })
        : await onAddStudent({
            id: `std-${Date.now()}`,
            nisn: finalNisn,
            name: formName.trim().toUpperCase(),
            gender: formGender,
            className: formClass.trim().toUpperCase()
          });

      if (result && result.ok === false) {
        setFormError(result.error || 'Gagal menyimpan siswa ke database Supabase.');
        return;
      }
      setIsFormModalOpen(false);
    } finally {
      setIsSavingStudent(false);
    }
  };

  // 1. UNDUH TEMPLATE EXCEL RESMI
  const handleDownloadTemplate = () => {
    const templateData = [
      { 'No': 1, 'NISN': '0124380120', 'Nama Siswa': 'ABDUL DZAKI', 'Jenis Kelamin': 'Laki-Laki', 'Kelas': 'IX.2' },
      { 'No': 2, 'NISN': '3143712335', 'Nama Siswa': 'ABIZAR ADHAM SYARIF', 'Jenis Kelamin': 'Laki-Laki', 'Kelas': 'VII.1' },
      { 'No': 3, 'NISN': '0121201788', 'Nama Siswa': 'ADELIA TRI ANUGRAH', 'Jenis Kelamin': 'Perempuan', 'Kelas': 'IX.3' },
      { 'No': 4, 'NISN': '0121932762', 'Nama Siswa': 'ADHIWA BINTANG FATULLAH', 'Jenis Kelamin': 'Laki-Laki', 'Kelas': 'IX.3' }
    ];

    const worksheet = XLSX.utils.json_to_sheet(templateData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Roster_Siswa');
    XLSX.writeFile(workbook, 'Template_Import_Siswa_CBT_SMPN58.xlsx');
  };

  // 2. EKSPOR DATA SISWA (EXCEL)
  const handleExportStudents = () => {
    if (filteredStudents.length === 0) return;
    const exportData = filteredStudents.map((s, idx) => ({
      'No': idx + 1,
      'NISN': s.nisn,
      'Nama Siswa': s.name,
      'Jenis Kelamin': s.gender,
      'Kelas': s.className
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Daftar_Siswa');
    XLSX.writeFile(workbook, `Data_Siswa_SMPN58_${classFilter !== 'all' ? classFilter : 'Semua_Kelas'}.xlsx`);
  };

  // 3. PARSE FILE EXCEL / CSV UNTUK IMPORT
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportFileName(file.name);
    setImportError('');

    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const buffer = evt.target?.result as ArrayBuffer;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const rawJson: any[] = XLSX.utils.sheet_to_json(worksheet);

        if (rawJson.length === 0) {
          setImportError('File kosong atau tidak memiliki data yang valid.');
          return;
        }

        const parsed: Student[] = rawJson
          .map((row, idx) => {
            const nisn = String(row['NISN'] || row['nisn'] || row['Nomor Induk'] || '').trim();
            const name = String(row['Nama Siswa'] || row['Nama'] || row['name'] || '').trim().toUpperCase();
            const gender = String(row['Jenis Kelamin'] || row['Gender'] || row['JK'] || 'Laki-Laki').trim();
            const className = String(row['Kelas'] || row['Class'] || 'VII.1').trim();

            if (!name) return null;
            const isPlaceholderNisn = !nisn || /^[-–—_.\s0]+$/.test(nisn);
            return {
              id: `std-imp-${Date.now()}-${idx}`,
              nisn: isPlaceholderNisn ? `TMP-${Date.now().toString().slice(-6)}-${idx}` : nisn,
              name,
              gender: formatStudentGender(gender),
              className: className || 'VII.1'
            };
          })
          .filter(Boolean) as Student[];

        setImportPreview(parsed);
      } catch (err: any) {
        setImportError('Gagal membaca file Excel/CSV: ' + (err.message || 'Format tidak didukung'));
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // 4. KONFIRMASI SIMPAN IMPORT
  const handleConfirmImport = () => {
    if (importPreview.length === 0) return;
    onBulkInsertStudents(importPreview);
    setIsImportModalOpen(false);
    setImportPreview([]);
    setImportFileName('');
  };

  return (
    <div className="space-y-6">
      {/* 1. HEADER SECTION */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <span>Manajemen Data Siswa (Roster Siswa)</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 font-bold">
              {students.length} Siswa Terdaftar
            </span>
          </h3>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            Database siswa resmi SMPN 58 Palembang untuk login dan verifikasi pengerjaan ujian
          </p>
        </div>

        {/* Action Buttons Header */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleDownloadTemplate}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            title="Download Template Excel Format Kolom Roster"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Unduh Template</span>
          </button>

          <button
            onClick={() => setIsImportModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <Upload className="w-4 h-4 text-violet-600" />
            <span>Import Excel / CSV</span>
          </button>

          <button
            onClick={handleOpenAdd}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <PlusCircle className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <span>Tambah Siswa</span>
          </button>
        </div>
      </div>

      {/* 2. SUBTABS (ROSTER SISWA vs PARTISIPASI NILAI) */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 gap-6 text-xs font-semibold">
        <button
          onClick={() => setSubTab('roster')}
          className={`pb-3 border-b-2 transition flex items-center gap-2 ${
            subTab === 'roster'
              ? 'border-violet-600 text-violet-600 dark:text-violet-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Daftar Siswa Terdaftar ({students.length})</span>
        </button>

        <button
          onClick={() => setSubTab('participation')}
          className={`pb-3 border-b-2 transition flex items-center gap-2 ${
            subTab === 'participation'
              ? 'border-violet-600 text-violet-600 dark:text-violet-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>Partisipasi & Nilai Ujian ({results.length})</span>
        </button>
      </div>

      {/* ============================================================== */}
      {/* VIEW SUBTAB 1: ROSTER SISWA TERDAFTAR (FULL CRUD)              */}
      {/* ============================================================== */}
      {subTab === 'roster' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={localSearch}
                  onChange={e => setLocalSearch(e.target.value)}
                  placeholder="Cari nama atau NISN siswa..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {/* Filter Kelas */}
              <select
                value={classFilter}
                onChange={e => setClassFilter(e.target.value)}
                className="py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 font-semibold"
              >
                <option value="all">Semua Kelas ({classList.length} Kelas)</option>
                {classList.map(cls => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              {selectedIds.length > 0 && (
                <button
                  onClick={() => onBulkDeleteStudents(selectedIds)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-800 text-slate-700 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 font-semibold text-xs transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                  <span>Hapus {selectedIds.length} Siswa</span>
                </button>
              )}

              <button
                onClick={handleExportStudents}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Ekspor Excel</span>
              </button>
            </div>
          </div>

          {/* Table Roster Siswa */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase text-[11px] sticky top-0 z-10 backdrop-blur-md">
                  <tr>
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={isAllSelected}
                        onChange={toggleSelectAll}
                        className="rounded accent-violet-600 cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-4 w-14">No</th>
                    <th className="py-3 px-4">NISN</th>
                    <th className="py-3 px-4">Nama Siswa</th>
                    <th className="py-3 px-4">Jenis Kelamin</th>
                    <th className="py-3 px-4">Kelas</th>
                    <th className="py-3 px-4 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Tidak ada siswa yang sesuai dengan filter pencarian.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((s, idx) => {
                      const isSelected = selectedIds.includes(s.id);
                      return (
                        <tr
                          key={s.id || idx}
                          className={`transition ${
                            isSelected
                              ? 'bg-violet-50/50 dark:bg-violet-950/30'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectRow(s.id)}
                              className="rounded accent-violet-600 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-slate-100">
                            {s.nisn}
                          </td>
                          <td className="py-3 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-full bg-violet-600 text-white font-bold text-[11px] flex items-center justify-center">
                              {s.name.charAt(0)}
                            </div>
                            <span>{s.name}</span>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                formatStudentGender(s.gender) === 'Perempuan'
                                  ? 'bg-pink-100 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300'
                                  : 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                              }`}
                            >
                              {formatStudentGender(s.gender)}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-bold text-violet-600 dark:text-violet-400">
                            {s.className}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() => handleOpenEdit(s)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/40 transition"
                                title="Edit Siswa"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => onDeleteStudent(s.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                                title="Hapus Siswa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* VIEW SUBTAB 2: PARTISIPASI & HASIL UJIAN SISWA                 */}
      {/* ============================================================== */}
      {subTab === 'participation' && (
        <div className="space-y-4">
          {/* Filter Bar Partisipasi & Nilai Ujian */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2.5 flex-wrap flex-1">
              <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={participationSearch}
                  onChange={e => setParticipationSearch(e.target.value)}
                  placeholder="Cari nama siswa atau mapel..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {/* Filter Mata Pelajaran */}
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs max-w-full min-w-0 w-full sm:w-auto">
                <BookOpen className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                <select
                  value={participationSubjectFilter}
                  onChange={e => setParticipationSubjectFilter(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer min-w-0 max-w-full flex-1 [color-scheme:light] dark:[color-scheme:dark] [&>option]:bg-white [&>option]:text-slate-900 [&>option]:dark:bg-slate-900 [&>option]:dark:text-slate-100"
                >
                  <option value="ALL">Semua Mapel ({results.length})</option>
                  {participationSubjectOptions.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.count})
                    </option>
                  ))}
                </select>
              </div>

              {/* Filter Kelas */}
              <select
                value={participationClassFilter}
                onChange={e => setParticipationClassFilter(e.target.value)}
                className="py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 font-semibold cursor-pointer [color-scheme:light] dark:[color-scheme:dark] [&>option]:bg-white [&>option]:text-slate-900 [&>option]:dark:bg-slate-900 [&>option]:dark:text-slate-100"
              >
                <option value="ALL">Semua Kelas</option>
                {classList.map(cls => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>
            </div>

            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
              Menampilkan <strong className="text-slate-900 dark:text-white">{filteredParticipationResults.length}</strong> dari {results.length} data
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Nama Siswa</th>
                    <th className="py-3 px-4">Kelas</th>
                    <th className="py-3 px-4">Mata Pelajaran</th>
                    <th className="py-3 px-4">Nilai Akhir</th>
                    <th className="py-3 px-4">Status Kelulusan</th>
                    <th className="py-3 px-4">Waktu Selesai</th>
                    <th className="py-3 px-4">Pelanggaran</th>
                    <th className="py-3 px-4 text-center">Lembar Jawaban</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                  {filteredParticipationResults.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        {results.length === 0
                          ? 'Belum ada siswa yang menyelesaikan ujian.'
                          : 'Tidak ada data partisipasi yang sesuai dengan filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredParticipationResults.map((r, i) => {
                      const resolvedClass = resolveStudentSingleClass(r.studentName, r.className, students) || r.className;
                      const subjectName = r.subjectTitle || subjectTitleMap.get(r.subjectId) || '-';
                      return (
                        <tr key={r.id || i} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-violet-600 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                              {r.studentName.charAt(0)}
                            </div>
                            <span>{r.studentName}</span>
                          </td>
                          <td className="py-3 px-4 font-semibold text-violet-600 dark:text-violet-400">{resolvedClass}</td>
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-300 font-medium">{subjectName}</td>
                          <td className="py-3 px-4 font-bold text-violet-600 dark:text-violet-400">{r.score}%</td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r.score >= 75
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {r.score >= 75 ? t.passedStatus : t.remedialStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-400">{r.submittedAt}</td>
                          <td className="py-3 px-4">
                            {r.violationCount > 0 ? (
                              <span className="text-rose-600 font-bold">{r.violationCount}x</span>
                            ) : (
                              <span className="text-emerald-600 font-semibold">Tertib (0)</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <button
                              onClick={() => onViewDossier(r)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold hover:bg-violet-600 hover:text-white transition cursor-pointer"
                            >
                              Dossier
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: TAMBAH / EDIT SISWA MANUAL                            */}
      {/* ============================================================== */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                {editingStudent ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
              </h3>
              <button onClick={() => setIsFormModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  NISN (Nomor Induk Siswa Nasional)
                </label>
                <input
                  type="text"
                  value={formNisn}
                  onChange={e => {
                    setFormNisn(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="Contoh: 0124380120 (kosongkan / '-' otomatis dibuat unik)"
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Nama Lengkap Siswa
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={e => setFormName(e.target.value.toUpperCase())}
                  placeholder="Contoh: AHMAD FAUZAN"
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Jenis Kelamin
                  </label>
                  <select
                    value={formGender}
                    onChange={e => setFormGender(e.target.value as any)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  >
                    <option value="Laki-Laki">Laki-Laki</option>
                    <option value="Perempuan">Perempuan</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Kelas
                  </label>
                  <input
                    type="text"
                    required
                    value={formClass}
                    onChange={e => setFormClass(e.target.value.toUpperCase())}
                    placeholder="Contoh: IX.2"
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold"
                  />
                </div>
              </div>

              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isSavingStudent}
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingStudent}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  <PlusCircle className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span>{isSavingStudent ? 'Menyimpan...' : 'Simpan Siswa'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 2: IMPORT EXCEL / CSV DENGAN PREVIEW                     */}
      {/* ============================================================== */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col p-6 space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 flex items-center justify-center font-bold">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-base">
                    Import Roster Siswa dari Excel / CSV
                  </h3>
                  <p className="text-xs text-slate-400">
                    Pilih file .xlsx atau .csv sesuai format template
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsImportModalOpen(false);
                  setImportPreview([]);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Upload Area */}
            <div className="p-6 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl text-center space-y-2 bg-slate-50/50 dark:bg-slate-800/20">
              <FileSpreadsheet className="w-8 h-8 text-violet-600 mx-auto" />
              <div>
                <label className="text-xs font-bold text-violet-600 hover:underline cursor-pointer">
                  Klik di sini untuk memilih file Excel / CSV
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Mendukung file .xlsx (Excel) dan .csv dari Dapodik atau Roster Sekolah
                </p>
              </div>
              {importFileName && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 text-xs font-bold mt-2">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{importFileName} ({importPreview.length} Siswa Terdeteksi)</span>
                </div>
              )}
            </div>

            {importError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-rose-600 text-xs text-center">
                {importError}
              </div>
            )}

            {/* Preview Parsed Rows */}
            {importPreview.length > 0 && (
              <div className="flex-1 overflow-hidden flex flex-col space-y-2">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Preview 5 Data Siswa Pertama:
                </span>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl max-h-48 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 text-[10px] uppercase">
                      <tr>
                        <th className="py-2 px-3">NISN</th>
                        <th className="py-2 px-3">Nama Siswa</th>
                        <th className="py-2 px-3">Jenis Kelamin</th>
                        <th className="py-2 px-3">Kelas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                      {importPreview.slice(0, 5).map((row, i) => (
                        <tr key={i}>
                          <td className="py-1.5 px-3 font-mono">{row.nisn}</td>
                          <td className="py-1.5 px-3 font-bold">{row.name}</td>
                          <td className="py-1.5 px-3">{formatStudentGender(row.gender)}</td>
                          <td className="py-1.5 px-3 font-bold text-violet-600">{row.className}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setIsImportModalOpen(false);
                  setImportPreview([]);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-xs transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importPreview.length === 0}
                onClick={handleConfirmImport}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 font-semibold text-xs transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>Simpan {importPreview.length} Siswa ke Database</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
