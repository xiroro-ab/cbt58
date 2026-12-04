import { ExamSession, ExamResult } from '@/types/cbt';
import { supabase, isSupabaseConfigured } from './supabaseClient';
import {
  upsertExamSession,
  fetchActiveExamSessions,
  deleteExamSession,
  resetExamSession,
  completeExamSession,
  writeProctorCommand,
  readProctorCommand,
  clearProctorCommand
} from './examSessionService';

const SESSIONS_STORAGE_KEY = 'cbt_live_sessions';
const COMMAND_STORAGE_KEY = 'cbt_teacher_command';
const CHANNEL_NAME = 'cbt_live_monitoring_channel';

export type ProctorActionType = 'FORCE_FINISH' | 'RESET_VIOLATION' | 'RESET_EXAM';

export interface ProctorCommand {
  id?: string;
  action: ProctorActionType;
  studentName: string;
  subjectId: string;
  className?: string;
  timestamp: number;
  score?: number;
  totalEarned?: number;
  totalMax?: number;
}

export type ResultChangeAction = 'INSERT' | 'UPDATE' | 'DELETE';
export interface ResultChangePayload {
  action: ResultChangeAction;
  subjectId: string;
  result?: ExamResult;
  resultId?: string;
  studentName?: string;
}

export interface BroadcastAnnouncement {
  id: string;
  text: string;
  senderName?: string;
  subjectId?: string;
  timestamp: number;
}

export interface TeacherStatusPayload {
  teacherId: string;
  status: 'Aktif Mengawas' | 'Standby' | 'Offline';
  lastLogin: string;
}

export const ANNOUNCEMENT_STORAGE_KEY = 'cbt_active_broadcast';

// Set of listeners for live sessions updates (Teacher View)
const liveSessionListeners = new Set<(sessions: ExamSession[]) => void>();

// Set of listeners for proctor commands (Student View)
const studentCommandListeners = new Set<(cmd: ProctorCommand) => void>();

// Set of listeners for exam results changes (Teacher Dashboard & Database Nilai)
const resultChangeListeners = new Set<(payload: ResultChangePayload) => void>();

// Set of listeners for proctor announcements (Student & Teacher View)
const announcementListeners = new Set<(announcement: BroadcastAnnouncement) => void>();

// Set of listeners for teacher active status changes (Realtime Presence)
const teacherStatusListeners = new Set<(payload: TeacherStatusPayload) => void>();

// Singleton BroadcastChannel untuk sinkronisasi antar-tab dalam browser yang sama
let sharedBc: BroadcastChannel | null = null;
function getSharedBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined') return null;
  if (!('BroadcastChannel' in window)) return null;
  if (!sharedBc) {
    try {
      sharedBc = new BroadcastChannel(CHANNEL_NAME);
      sharedBc.addEventListener('message', (event: MessageEvent) => {
        if (event.data?.type === 'SESSION_UPDATE' || event.data?.type === 'SESSION_REMOVED') {
          const sessions = getStoredSessions();
          liveSessionListeners.forEach(fn => {
            try { fn(sessions); } catch {}
          });
        } else if (event.data?.type === 'PROCTOR_COMMAND' && event.data.command) {
          studentCommandListeners.forEach(fn => {
            try { fn(event.data.command); } catch {}
          });
        } else if (event.data?.type === 'RESULT_CHANGE' && event.data.payload) {
          resultChangeListeners.forEach(fn => {
            try { fn(event.data.payload); } catch {}
          });
        } else if (event.data?.type === 'ANNOUNCEMENT_BROADCAST' && event.data.announcement) {
          announcementListeners.forEach(fn => {
            try { fn(event.data.announcement); } catch {}
          });
        } else if (event.data?.type === 'TEACHER_STATUS_BROADCAST' && event.data.payload) {
          teacherStatusListeners.forEach(fn => {
            try { fn(event.data.payload); } catch {}
          });
        }
      });
    } catch {
      sharedBc = null;
    }
  }
  return sharedBc;
}

// Singleton Supabase Realtime Channel untuk sinkronisasi lintas perangkat (HP siswa <-> Laptop pengawas)
let sharedSupaChannel: any = null;
let batchBroadcastTimeout: ReturnType<typeof setTimeout> | null = null;
const pendingBroadcastSessions = new Map<string, ExamSession>();

function scheduleBatchedBroadcastNotification() {
  if (batchBroadcastTimeout) return;
  batchBroadcastTimeout = setTimeout(() => {
    batchBroadcastTimeout = null;
    if (pendingBroadcastSessions.size === 0 || liveSessionListeners.size === 0) return;

    const current = getStoredSessions();
    const map = new Map<string, ExamSession>();
    for (const s of current) {
      if (s?.studentName) map.set(s.studentName.toLowerCase().trim(), s);
    }
    for (const [name, sess] of pendingBroadcastSessions.entries()) {
      map.set(name, sess);
    }
    pendingBroadcastSessions.clear();

    const updated = Array.from(map.values());
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(updated));
    } catch {}
    liveSessionListeners.forEach(fn => {
      try { fn(updated); } catch {}
    });
  }, 1500);
}

function initSupabaseChannel() {
  if (!isSupabaseConfigured || typeof window === 'undefined') return null;
  if (!sharedSupaChannel) {
    try {
      sharedSupaChannel = supabase.channel('cbt_live_room', {
        config: { broadcast: { self: true } }
      });

      // Pasang listeners broadcast sebelum memanggil .subscribe()
      sharedSupaChannel
        .on('broadcast', { event: 'session_heartbeat' }, (payload: any) => {
          // OPTIMASI SKALABILITAS 300 SISWA:
          // Jika client ini bukan pengawas (tidak ada listener liveSessionListeners aktif),
          // abaikan detak jantung siswa lain dan jangan tulis ke localStorage untuk menghemat 100% CPU HP siswa!
          if (liveSessionListeners.size === 0) return;

          const session: ExamSession = payload.payload;
          if (session && session.studentName) {
            pendingBroadcastSessions.set(session.studentName.toLowerCase().trim(), session);
            scheduleBatchedBroadcastNotification();
          }
        })
        .on('broadcast', { event: 'session_removed' }, (payload: any) => {
          if (liveSessionListeners.size === 0) return;

          const { studentName, subjectId } = payload.payload || {};
          if (studentName) {
            const cleanName = studentName.toLowerCase().trim();
            const current = getStoredSessions();
            const filtered = current.filter(
              s => s.studentName.toLowerCase().trim() !== cleanName
            );
            localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(filtered));
            liveSessionListeners.forEach(fn => {
              try { fn(filtered); } catch {}
            });
          }
        })
        .on('broadcast', { event: 'proctor_command' }, (payload: any) => {
          const cmd: ProctorCommand = payload.payload;
          if (cmd) {
            studentCommandListeners.forEach(fn => {
              try { fn(cmd); } catch {}
            });
          }
        })
        .on('broadcast', { event: 'result_change' }, (payload: any) => {
          const changePayload: ResultChangePayload = payload.payload;
          if (changePayload) {
            resultChangeListeners.forEach(fn => {
              try { fn(changePayload); } catch {}
            });
          }
        })
        .on('broadcast', { event: 'exam_announcement' }, (payload: any) => {
          const ann: BroadcastAnnouncement = payload.payload;
          if (ann && ann.text) {
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem(ANNOUNCEMENT_STORAGE_KEY, JSON.stringify(ann));
              } catch {}
            }
            announcementListeners.forEach(fn => {
              try { fn(ann); } catch {}
            });
          }
        })
        .on('broadcast', { event: 'teacher_status_changed' }, (payload: any) => {
          const data: TeacherStatusPayload = payload.payload;
          if (data && data.teacherId) {
            teacherStatusListeners.forEach(fn => {
              try { fn(data); } catch {}
            });
          }
        })
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            // Channel aktif terhubung
          }
        });
    } catch (e) {
      console.warn('Gagal inisialisasi Realtime Channel Supabase:', e);
    }
  }
  return sharedSupaChannel;
}

// Inisialisasi awal channel di environment browser.
// Realtime Supabase sengaja TIDAK dibuka di sini: siswa tidak boleh memakai koneksi Realtime.
// Channel Supabase hanya dibuat lazy oleh fitur guru (hasil/status/pengumuman).
if (typeof window !== 'undefined') {
  getSharedBroadcastChannel();

  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === SESSIONS_STORAGE_KEY) {
      const sessions = getStoredSessions();
      liveSessionListeners.forEach(fn => {
        try { fn(sessions); } catch {}
      });
    } else if (e.key === COMMAND_STORAGE_KEY && e.newValue) {
      try {
        const cmd: ProctorCommand = JSON.parse(e.newValue);
        studentCommandListeners.forEach(fn => {
          try { fn(cmd); } catch {}
        });
      } catch {}
    } else if (e.key === ANNOUNCEMENT_STORAGE_KEY && e.newValue) {
      try {
        const ann: BroadcastAnnouncement = JSON.parse(e.newValue);
        announcementListeners.forEach(fn => {
          try { fn(ann); } catch {}
        });
      } catch {}
    }
  });
}

function sessionKey(session: Pick<ExamSession, 'subjectId' | 'studentName' | 'className'>): string {
  return `${session.subjectId}|${(session.className || '').toLowerCase().trim()}|${session.studentName.toLowerCase().trim()}`;
}

/**
 * Mengambil seluruh sesi ujian siswa yang sedang aktif dari memori lokal (fail-safe)
 */
export function getStoredSessions(): ExamSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const list: ExamSession[] = JSON.parse(raw);
    const now = Date.now();

    // Deduplikasi per nama + kelas + mapel: siswa kembar di rombel berbeda tidak saling menimpa.
    const dedupedMap = new Map<string, ExamSession>();
    for (const s of list) {
      if (!s || !s.studentName) continue;
      const key = sessionKey(s);
      const existing = dedupedMap.get(key);
      if (!existing || s.lastHeartbeat > existing.lastHeartbeat) {
        dedupedMap.set(key, s);
      }
    }
    const dedupedList = Array.from(dedupedMap.values());

    // Bersihkan sesi usang (tidak ada heartbeat > 120 detik, KECUALI yang statusnya blocked/terkunci)
    const active = dedupedList.filter(s => s.status === 'blocked' || (now - s.lastHeartbeat) < 120000);
    if (active.length !== list.length) {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(active));
    }
    return active;
  } catch {
    return [];
  }
}

// Throttle tulis DB: heartbeat normal tetap hemat, tetapi perubahan fokus dan
// pelanggaran harus langsung dikirim agar status monitoring tidak tertinggal.
const lastDbHeartbeat = new Map<string, number>();
const lastAnswersSent = new Map<string, string>();
const sessionWriteChains = new Map<string, Promise<void>>();

/**
 * Siswa melaporkan progres, status fokus, dan sisa waktu secara berkala (Heartbeat).
 * Data lintas perangkat disimpan ke tabel exam_sessions (polling guru), BUKAN Realtime broadcast.
 */
export function reportStudentSession(session: ExamSession, forceDbWrite = false) {
  if (typeof window === 'undefined' || !session || !session.studentName) return;

  const key = sessionKey(session);

  // 1. Simpan ke localStorage lokal (fail-safe refresh)
  let updated: ExamSession[] = [];
  try {
    const current = getStoredSessions();
    updated = [
      session,
      ...current.filter(s => sessionKey(s) !== key)
    ];
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(updated));
  } catch (e) {
    console.warn('Gagal simpan sesi live lokal:', e);
  }

  // Notifikasi listeners di tab aktif seketika
  liveSessionListeners.forEach(fn => {
    try { fn(updated); } catch {}
  });

  // 2. BroadcastChannel lokal (antar-tab di perangkat yang sama)
  const bc = getSharedBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'SESSION_UPDATE', session });
    } catch {}
  }

  // 3. Tulis ke database untuk guru di perangkat lain.
  const now = Date.now();
  const lastWrite = lastDbHeartbeat.get(key) || 0;
  const answersJson = JSON.stringify(session.answers || []);
  const includeAnswers = lastAnswersSent.get(key) !== answersJson;

  // Throttle detak jantung: jika forceDbWrite atau status blocked, kirim segera.
  // Untuk heartbeat rutin dan perubahan jawaban, berikan throttle minimal 8 detik agar tidak membanjiri server.
  if (!forceDbWrite && session.status !== 'blocked' && now - lastWrite < 8000) return;

  lastDbHeartbeat.set(key, now);
  if (includeAnswers) lastAnswersSent.set(key, answersJson);
  const previous = sessionWriteChains.get(key) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const ok = await upsertExamSession(session, includeAnswers);
      // Izinkan percobaan berikutnya segera jika jaringan/database gagal.
      if (!ok) {
        lastDbHeartbeat.delete(key);
        if (includeAnswers) lastAnswersSent.delete(key);
      }
    })
    .catch(() => {
      lastDbHeartbeat.delete(key);
      if (includeAnswers) lastAnswersSent.delete(key);
    });
  sessionWriteChains.set(key, next);
  void next.finally(() => {
    if (sessionWriteChains.get(key) === next) sessionWriteChains.delete(key);
  });
}

/**
 * Menghapus sesi aktif ketika siswa telah menyelesaikan ujian secara mandiri atau dipaksa selesai
 */
function clearStudentAttemptStorage(subjectId: string, studentName: string, className?: string) {
  if (typeof window === 'undefined') return;
  const cleanName = studentName.toLowerCase().trim();
  const cleanClass = (className || '').toLowerCase().trim();
  const keys = [
    ...(cleanClass ? [
      `cbt_blocked_${subjectId}_${cleanClass}_${cleanName}`,
      `cbt_exam_state_${subjectId}_${cleanClass}_${cleanName}`,
      `cbt_exam_questions_${subjectId}_${cleanClass}_${cleanName}`,
      `cbt_submitted_${subjectId}_${cleanClass}_${cleanName}`
    ] : []),
    `cbt_blocked_${subjectId}_${cleanName}`,
    `cbt_exam_state_${subjectId}_${cleanName}`,
    `cbt_exam_questions_${subjectId}_${cleanName}`,
    `cbt_submitted_${subjectId}_${cleanName}`,
    `cbt_answers_${studentName}_${subjectId}`
  ];
  keys.forEach(key => {
    try { localStorage.removeItem(key); } catch {}
  });
}

export async function removeStudentSession(studentName: string, subjectId?: string, className?: string): Promise<boolean> {
  if (typeof window === 'undefined' || !studentName) return false;
  let deleted = true;
  try {
    const cleanName = studentName.toLowerCase().trim();
    const cleanClass = (className || '').toLowerCase().trim();
    const current = getStoredSessions();
    const filtered = current.filter(s => {
      if (s.studentName.toLowerCase().trim() !== cleanName) return true;
      if (subjectId && s.subjectId !== subjectId) return true;
      if (cleanClass && (s.className || '').toLowerCase().trim() !== cleanClass) return true;
      return false;
    });
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(filtered));

    // Notifikasi listeners lokal
    liveSessionListeners.forEach(fn => {
      try { fn(filtered); } catch {}
    });

    const bc = getSharedBroadcastChannel();
    if (bc) {
      bc.postMessage({ type: 'SESSION_REMOVED', studentName, subjectId, className });
    }

    if (subjectId) {
      const key = `${subjectId}|${cleanClass}|${cleanName}`;
      const pending = sessionWriteChains.get(key);
      if (pending) await pending.catch(() => {});
      lastDbHeartbeat.delete(key);
      lastAnswersSent.delete(key);
      deleted = await deleteExamSession(subjectId, studentName, className);
    }
  } catch {
    deleted = false;
  }
  return deleted;
}

/**
 * Pengawas / Guru mengirim instruksi kontrol ke siswa tertentu
 */
export async function sendProctorCommand(cmd: {
  action: ProctorActionType;
  studentName: string;
  subjectId: string;
  className?: string;
  score?: number;
  totalEarned?: number;
  totalMax?: number;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const payload: ProctorCommand = {
    ...cmd,
    id: cmdId,
    timestamp: Date.now()
  };

  // 1. Simpan ke localStorage agar tab siswa di perangkat yang sama langsung bereaksi
  try {
    localStorage.setItem(COMMAND_STORAGE_KEY, JSON.stringify(payload));
  } catch {}

  // 2. BroadcastChannel lokal (same-device, antar-tab)
  const bc = getSharedBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'PROCTOR_COMMAND', command: payload });
    } catch {}
  }

  // 2b. Supabase Realtime Broadcast (sub-detik lintas perangkat jika channel aktif)
  const supa = initSupabaseChannel();
  if (supa) {
    try {
      supa.send({
        type: 'broadcast',
        event: 'proctor_command',
        payload
      });
    } catch {}
  }

  // 3. Update sesi lokal seketika
  const cleanName = cmd.studentName.toLowerCase().trim();
  const cleanClass = (cmd.className || '').toLowerCase().trim();
  const matches = (s: ExamSession) =>
    s.studentName.toLowerCase().trim() === cleanName &&
    s.subjectId === cmd.subjectId &&
    (!cleanClass || (s.className || '').toLowerCase().trim() === cleanClass);

  if (cmd.action === 'RESET_VIOLATION') {
    if (typeof window !== 'undefined') {
      try {
        if (cleanClass) localStorage.removeItem(`cbt_blocked_${cmd.subjectId}_${cleanClass}_${cleanName}`);
        localStorage.removeItem(`cbt_blocked_${cmd.subjectId}_${cleanName}`);
        const stateKey = cleanClass
          ? `cbt_exam_state_${cmd.subjectId}_${cleanClass}_${cleanName}`
          : `cbt_exam_state_${cmd.subjectId}_${cleanName}`;
        const saved = localStorage.getItem(stateKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          parsed.violationCount = 0;
          parsed.isLocked = false;
          localStorage.setItem(stateKey, JSON.stringify(parsed));
        }
      } catch {}
    }

    const current = getStoredSessions();
    const updated = current.map(s => {
      if (matches(s)) {
        return {
          ...s,
          violationCount: 0,
          status: 'ongoing' as const,
          isFocus: true,
          lastHeartbeat: Date.now()
        };
      }
      return s;
    });
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(updated));
    liveSessionListeners.forEach(fn => {
      try { fn(updated); } catch {}
    });
  } else if (cmd.action === 'RESET_EXAM') {
    if (typeof window !== 'undefined') {
      try {
        clearStudentAttemptStorage(cmd.subjectId, cmd.studentName, cmd.className);
      } catch {}
    }
    await removeStudentSession(cmd.studentName, cmd.subjectId, cmd.className);
  } else if (cmd.action === 'FORCE_FINISH') {
    if (typeof window !== 'undefined') {
      try {
        clearStudentAttemptStorage(cmd.subjectId, cmd.studentName, cmd.className);
      } catch {}
    }
    await removeStudentSession(cmd.studentName, cmd.subjectId, cmd.className);
  }

  // 4. Tulis perintah dan status sesi secara berurutan di server. FORCE_FINISH
  // harus menutup sesi dengan status completed agar polling guru tidak membaca
  // ulang baris lama sebagai "Mengerjakan".
  const commandOk = await writeProctorCommand(
    cmd.subjectId,
    cmd.studentName,
    cmd.className,
    cmd.action,
    payload.timestamp,
    cmdId,
    cmd.score,
    cmd.totalEarned,
    cmd.totalMax
  );

  let sessionOk = true;
  if (cmd.action === 'RESET_VIOLATION') {
    sessionOk = await resetExamSession(cmd.subjectId, cmd.studentName, cmd.className);
  } else if (cmd.action === 'FORCE_FINISH') {
    sessionOk = await completeExamSession(cmd.subjectId, cmd.studentName, cmd.className);
  } else if (cmd.action === 'RESET_EXAM') {
    sessionOk = await deleteExamSession(cmd.subjectId, cmd.studentName, cmd.className);
  }

  return commandOk && sessionOk;
}

/**
 * Mengirim notifikasi perubahan data hasil ujian (Realtime Broadcast ke Dashboard & Database Nilai)
 */
export function notifyResultChanged(payload: ResultChangePayload) {
  if (typeof window === 'undefined') return;

  // 1. Notifikasi listeners lokal di tab aktif
  resultChangeListeners.forEach(fn => {
    try { fn(payload); } catch {}
  });

  // 2. Siarkan via BroadcastChannel lokal (antar-tab browser sama)
  const bc = getSharedBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'RESULT_CHANGE', payload });
    } catch {}
  }

  // 3. Siarkan via Supabase Realtime Channel (lintas perangkat / PC guru & laptop siswa)
  const supa = initSupabaseChannel();
  if (supa) {
    try {
      supa.send({
        type: 'broadcast',
        event: 'result_change',
        payload
      });
    } catch {}
  }
}

/**
 * Guru/Dashboard mendengarkan pembaruan hasil ujian secara realtime
 */
export function subscribeToResultChanges(onResultChange: (payload: ResultChangePayload) => void): () => void {
  resultChangeListeners.add(onResultChange);
  return () => {
    resultChangeListeners.delete(onResultChange);
  };
}

/**
 * Menyiarkan pembaruan status dewan guru secara instan lintas jaringan/browser (Realtime Broadcast)
 */
export function broadcastTeacherStatus(
  teacherId: string,
  status: 'Aktif Mengawas' | 'Standby' | 'Offline',
  lastLogin?: string
) {
  const payload: TeacherStatusPayload = {
    teacherId,
    status,
    lastLogin: lastLogin || new Date().toISOString()
  };

  // 1. Notifikasi listener lokal internal
  teacherStatusListeners.forEach(fn => {
    try { fn(payload); } catch {}
  });

  // 2. Siarkan via BroadcastChannel lokal (antar-tab browser sama)
  const bc = getSharedBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'TEACHER_STATUS_BROADCAST', payload });
    } catch {}
  }

  // 3. Siarkan via Supabase Realtime Broadcast (sub-detik lintas internet & koneksi berbeda)
  const supa = initSupabaseChannel();
  if (supa) {
    try {
      supa.send({
        type: 'broadcast',
        event: 'teacher_status_changed',
        payload
      });
    } catch {}
  }
}

/**
 * Berlangganan pembaruan status keaktifan dewan guru secara realtime
 */
export function subscribeToTeacherStatus(onStatusChange: (payload: TeacherStatusPayload) => void): () => void {
  teacherStatusListeners.add(onStatusChange);
  initSupabaseChannel();
  getSharedBroadcastChannel();
  return () => {
    teacherStatusListeners.delete(onStatusChange);
  };
}

/**
 * Siswa mendengarkan instruksi dari Pengawas (Paksa Selesai / Buka Kunci)
 */
export function subscribeToStudentCommands(
  studentName: string,
  subjectId: string,
  onCommand: (cmd: ProctorCommand) => void,
  className?: string
): () => void {
  if (typeof window === 'undefined') return () => {};

  const cleanName = studentName.toLowerCase().trim();
  const cleanClass = (className || '').toLowerCase().trim();
  let stopped = false;
  const handledCommandIds = new Set<string>();

  const deliver = (cmd: ProctorCommand) => {
    if (stopped || !cmd) return;
    const cmdId = cmd.id || `${cmd.action}_${cmd.timestamp}`;
    if (handledCommandIds.has(cmdId)) return;
    if (cmd.studentName.toLowerCase().trim() !== cleanName) return;
    if (cmd.subjectId !== subjectId) return;
    if (cleanClass && (cmd.className || '').toLowerCase().trim() && (cmd.className || '').toLowerCase().trim() !== cleanClass) return;

    handledCommandIds.add(cmdId);
    onCommand(cmd);
  };

  // Jalur lokal (tab yang sama / BroadcastChannel / Realtime broadcast)
  const commandHandler = (cmd: ProctorCommand) => deliver(cmd);
  studentCommandListeners.add(commandHandler);

  // 1. Inisialisasi saat mount: Cek apakah ada perintah di database.
  // Jika pengawas telah memerintahkan FORCE_FINISH, eksekusi langsung!
  // Jika perintahnya adalah RESET_EXAM usang (dari sesi sebelum siswa login), bersihkan agar tidak auto-kick.
  void readProctorCommand(subjectId, studentName, className).then(initialCmd => {
    if (stopped) return;
    if (initialCmd) {
      handledCommandIds.add(initialCmd.id);
      void clearProctorCommand(subjectId, studentName, className);
      if (initialCmd.action === 'FORCE_FINISH') {
        onCommand({
          id: initialCmd.id,
          action: 'FORCE_FINISH',
          studentName,
          subjectId,
          className,
          timestamp: initialCmd.commandAt,
          score: initialCmd.score,
          totalEarned: initialCmd.totalEarned,
          totalMax: initialCmd.totalMax
        });
      }
    }
  });

  // 2. Jalur lintas perangkat: polling database untuk menerima perintah baru (FORCE_FINISH, RESET_VIOLATION, RESET_EXAM).
  // Menggunakan interval adaptif 7-10 detik dengan jitter acak agar 150+ siswa tidak membanjiri Supabase
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  const poll = async () => {
    if (stopped) return;
    try {
      const cmd = await readProctorCommand(subjectId, studentName, className);
      if (!cmd || stopped) return;
      if (handledCommandIds.has(cmd.id)) return;

      handledCommandIds.add(cmd.id);
      void clearProctorCommand(subjectId, studentName, className);
      onCommand({
        id: cmd.id,
        action: cmd.action,
        studentName,
        subjectId,
        className,
        timestamp: cmd.commandAt,
        score: cmd.score,
        totalEarned: cmd.totalEarned,
        totalMax: cmd.totalMax
      });
    } catch {}
  };

  const scheduleNextPoll = () => {
    if (stopped) return;
    // Interval 20-30 detik dengan jitter acak agar 300 siswa tidak membanjiri Supabase Free Tier
    const delay = 20000 + Math.floor(Math.random() * 10000);
    pollTimer = setTimeout(async () => {
      await poll();
      scheduleNextPoll();
    }, delay);
  };

  scheduleNextPoll();

  return () => {
    stopped = true;
    studentCommandListeners.delete(commandHandler);
    if (pollTimer) clearTimeout(pollTimer);
  };
}

/**
 * Pengawas mendengarkan seluruh pembaruan sesi siswa secara realtime
 */
export function subscribeToLiveSessions(
  onUpdate: (sessions: ExamSession[]) => void,
  subjectId?: string
): () => void {
  if (typeof window === 'undefined') return () => {};

  let stopped = false;
  let remoteSessions: ExamSession[] = [];
  let hasRemoteSnapshot = false;
  let refreshInFlight = false;
  let lastSuccessfulRemoteFetch = 0;
  const observedHeartbeats = new Map<string, { lastHeartbeat: number; observedAt: number }>();

  const emit = () => {
    if (stopped) return;
    const merged = new Map<string, ExamSession>();
    // Sebelum query pertama selesai, localStorage membantu layar tidak kosong.
    // Setelah itu database harus menjadi sumber tampilan utama; cache lokal
    // yang timestamp-nya lebih baru tidak boleh menimpa status remote.
    const sourceSessions = hasRemoteSnapshot ? remoteSessions : getStoredSessions();
    for (const session of sourceSessions) {
      if (!session?.studentName) continue;
      const key = sessionKey(session);
      const existing = merged.get(key);
      if (!existing || session.lastHeartbeat > existing.lastHeartbeat) {
        merged.set(key, session);
      }
    }
    onUpdate(Array.from(merged.values()));
  };

  // Lokal: 2 detik (tab/perangkat yang sama). Database: 5 detik (lintas perangkat).
  const refreshRemote = async () => {
    if (stopped || refreshInFlight) return;
    refreshInFlight = true;
    try {
      const sessions = await fetchActiveExamSessions(subjectId);
      if (stopped) return;

      // Proteksi anti layar kosong saat lonjakan koneksi: jika fetch gagal/kosong tapi sebelumnya ada sesi aktif,
      // tahan data terakhir hingga 45 detik
      if ((!sessions || sessions.length === 0) && hasRemoteSnapshot && remoteSessions.length > 0) {
        if (Date.now() - lastSuccessfulRemoteFetch < 45000) {
          emit();
          return;
        }
      }

      if (sessions && sessions.length > 0) {
        lastSuccessfulRemoteFetch = Date.now();
      }

      const receivedAt = Date.now();
      const observedSessions = sessions.map(session => {
        const key = sessionKey(session);
        const previous = observedHeartbeats.get(key);
        // Catat timestamp observasi di laptop pengawas:
        // Jika sesi baru atau timestamp detak jantung siswa bertambah/berubah,
        // tandai bahwa sesi aktif teramati pada receivedAt (waktu laptop guru).
        const observedAt = !previous
          ? receivedAt
          : previous.lastHeartbeat !== session.lastHeartbeat
            ? receivedAt
            : previous.observedAt;

        observedHeartbeats.set(key, { lastHeartbeat: session.lastHeartbeat, observedAt });
        return { ...session, lastHeartbeatObservedAt: observedAt };
      });

      // Hilangkan sesi dari daftar hanya jika tidak ada detak jantung baru selama > 120 detik di sisi guru
      remoteSessions = observedSessions.filter(session =>
        session.status === 'blocked' || (receivedAt - (session.lastHeartbeatObservedAt ?? receivedAt)) < 120000
      );
      const activeKeys = new Set(remoteSessions.map(sessionKey));
      for (const key of observedHeartbeats.keys()) {
        if (!activeKeys.has(key)) observedHeartbeats.delete(key);
      }
      hasRemoteSnapshot = true;
      emit();
    } finally {
      refreshInFlight = false;
    }
  };

  emit();
  void refreshRemote();

  const localInterval = setInterval(emit, 2000);
  const remoteInterval = setInterval(refreshRemote, 5000);

  return () => {
    stopped = true;
    clearInterval(localInterval);
    clearInterval(remoteInterval);
  };
}

/**
 * Pengawas menyiarkan pengumuman kilat ke seluruh siswa yang sedang ujian
 * (Terkirim via Supabase Realtime Broadcast + Browser BroadcastChannel + LocalStorage)
 */
export function broadcastAnnouncementToStudents(announcement: {
  text: string;
  subjectId?: string;
  senderName?: string;
}) {
  if (typeof window === 'undefined') return;

  const payload: BroadcastAnnouncement = {
    id: `ann-${Date.now()}`,
    text: announcement.text,
    senderName: announcement.senderName || 'Guru Pengawas',
    subjectId: announcement.subjectId,
    timestamp: Date.now()
  };

  // 1. Simpan ke localStorage agar siswa yang baru masuk/refresh langsung membaca pengumuman ini
  try {
    localStorage.setItem(ANNOUNCEMENT_STORAGE_KEY, JSON.stringify(payload));
  } catch {}

  // 2. Siarkan via BroadcastChannel lokal (antar-tab browser sama)
  const bc = getSharedBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'ANNOUNCEMENT_BROADCAST', announcement: payload });
    } catch {}
  }

  // 3. Lintas perangkat: pengumuman sudah disimpan ke exam_messages oleh pemanggil.
  // Siswa membacanya lewat polling ringan, bukan koneksi Realtime.

  // 4. Picu listener lokal seketika
  announcementListeners.forEach(fn => {
    try { fn(payload); } catch {}
  });
}

/**
 * Siswa mendengarkan siaran pengumuman dari pengawas secara realtime
 */
export function subscribeToAnnouncements(
  callback: (announcement: BroadcastAnnouncement) => void
): () => void {
  announcementListeners.add(callback);
  return () => {
    announcementListeners.delete(callback);
  };
}

/**
 * Mengambil pengumuman terbaru yang masih berlaku (kurang dari 2 jam)
 */
export function getLatestStoredAnnouncement(): BroadcastAnnouncement | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ANNOUNCEMENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: BroadcastAnnouncement = JSON.parse(raw);
    if (parsed && parsed.text && Date.now() - parsed.timestamp < 2 * 60 * 60 * 1000) {
      return parsed;
    }
  } catch {}
  return null;
}
