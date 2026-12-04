import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabaseClient';
import { evaluateFullExam } from '@/lib/scoringEngine';
import { Question, ExamResult, ScoringRules } from '@/types/cbt';

export const maxDuration = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ANSWER_ITEMS = 500;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function buildDeterministicResultId(subjectId: string, name: string, className: string): Promise<string> {
  const input = `${subjectId}|${name.toLowerCase().trim()}|${className.toLowerCase().trim()}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const bytes = Array.from(new Uint8Array(digest).slice(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      subjectId,
      studentName,
      className = '',
      answers = [],
      violationCount = 0,
      preserveTimestamp = false,
      essayScores = {}
    } = body;

    if (!subjectId || typeof subjectId !== 'string' || !UUID_RE.test(subjectId) || !studentName?.trim()) {
      return NextResponse.json(
        { error: 'Data identitas siswa dan ID mapel wajib disertakan.' },
        { status: 400 }
      );
    }

    const cleanName = studentName.trim();
    const cleanClass = (className || '').trim();

    if (cleanName.length > 100 || cleanClass.length > 50) {
      return NextResponse.json(
        { error: 'Nama siswa atau kelas terlalu panjang.' },
        { status: 400 }
      );
    }

    const safeViolationCount = Math.max(0, Math.min(999, Number(violationCount) || 0));
    const safeAnswers = Array.isArray(answers)
      ? answers.filter(a => a && typeof a.questionId === 'string').slice(0, MAX_ANSWER_ITEMS)
      : [];
    const safeEssayScores: Record<string, number> = {};
    if (essayScores && typeof essayScores === 'object' && !Array.isArray(essayScores)) {
      for (const [key, value] of Object.entries(essayScores)) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          safeEssayScores[key] = value;
        }
      }
    }

    // Cek apakah sudah ada baris di exam_results untuk siswa & mapel ini
    let existingQuery = supabase
      .from('exam_results')
      .select('id, answers, submitted_at, violation_count')
      .eq('subject_id', subjectId)
      .ilike('student_name', escapeLike(cleanName));

    if (cleanClass) {
      existingQuery = existingQuery.ilike('class_name', escapeLike(cleanClass));
    }

    let { data: existing } = await existingQuery.order('submitted_at', { ascending: false });
    if ((!existing || existing.length === 0) && cleanClass) {
      const fbExisting = await supabase
        .from('exam_results')
        .select('id, answers, submitted_at, violation_count')
        .eq('subject_id', subjectId)
        .ilike('student_name', escapeLike(cleanName))
        .order('submitted_at', { ascending: false });
      existing = fbExisting.data;
    }

    const hasAnsweredItem = (arr: any) =>
      Array.isArray(arr) && arr.some(a => a && a.answer !== null && a.answer !== '' && !(Array.isArray(a.answer) && a.answer.length === 0));

    let finalAnswers = safeAnswers;

    // Jika payload jawaban kosong, coba ambil cadangan dari exam_sessions atau exam_results yang sudah ada
    if (!hasAnsweredItem(finalAnswers)) {
      const { data: sessRows } = await supabase
        .from('exam_sessions')
        .select('answers')
        .eq('subject_id', subjectId)
        .ilike('student_name', escapeLike(cleanName))
        .order('last_heartbeat', { ascending: false })
        .limit(3);

      const sessWithAns = sessRows?.find(r => hasAnsweredItem(r.answers));
      if (sessWithAns && Array.isArray(sessWithAns.answers)) {
        finalAnswers = sessWithAns.answers;
      } else if (existing && existing.length > 0 && hasAnsweredItem(existing[0].answers)) {
        finalAnswers = existing[0].answers;
      }
    }

    // 1. Ambil data mata pelajaran resmi & aturan penilaian dari Supabase
    const { data: subData } = await supabase
      .from('subjects')
      .select('*')
      .eq('id', subjectId)
      .single();

    const scoringRules: ScoringRules = subData?.scoring_rules || {
      'Pilihan Ganda': 1,
      'Pilihan Ganda Kompleks': 2,
      'Benar/Salah': 1,
      'Menjodohkan': 2,
      'Isian Singkat': 2,
      'Esai': 5
    };

    // 2. Ambil butir soal resmi berserta KUNCI JAWABAN murni dari database (Server-Side Only)
    const { data: qData, error: qError } = await supabase
      .from('questions')
      .select('*')
      .eq('subject_id', subjectId);

    if (qError || !qData || qData.length === 0) {
      return NextResponse.json(
        { error: 'Soal ujian tidak ditemukan di server.' },
        { status: 404 }
      );
    }

    const officialQuestions: Question[] = qData.map(row => ({
      id: row.id,
      subjectId: row.subject_id,
      type: row.type,
      questionText: row.question_text,
      mediaUrl: row.media_url,
      options: row.options || [],
      answer: row.answer,
      orderIndex: row.order_index
    }));

    // 3. Evaluasi nilai murni di sisi server (Mencegah manipulasi nilai dari DevTools browser siswa)
    const evaluation = evaluateFullExam(officialQuestions, finalAnswers, scoringRules, safeEssayScores);
    const evaluationSummary = {
      finalScore: Math.max(0, Math.min(100, Number(evaluation.finalScore) || 0)),
      totalEarned: Math.max(0, Number(evaluation.totalEarned) || 0),
      totalMax: Math.max(0, Number(evaluation.totalMax) || 0)
    };

    const nowIso = new Date().toISOString();
    const existingRow = existing && existing.length > 0 ? existing[0] : null;
    const effectiveSubmittedIso = (preserveTimestamp && existingRow?.submitted_at) ? existingRow.submitted_at : nowIso;
    const effectiveLocalStr = new Date(effectiveSubmittedIso).toLocaleString('id-ID');
    const effectiveViolation = preserveTimestamp && typeof existingRow?.violation_count === 'number'
      ? existingRow.violation_count
      : Math.max(safeViolationCount, Number(existingRow?.violation_count) || 0);
    const resultId = existingRow?.id || await buildDeterministicResultId(subjectId, cleanName, cleanClass);

    const resultPayload: ExamResult = {
      id: resultId,
      subjectId,
      subjectTitle: subData?.title || '',
      studentId: resultId,
      studentName: cleanName,
      className: cleanClass,
      score: evaluationSummary.finalScore,
      totalEarned: evaluationSummary.totalEarned,
      totalMax: evaluationSummary.totalMax,
      answers: finalAnswers,
      submittedAt: effectiveLocalStr,
      violationCount: effectiveViolation
    };

    // 4. Simpan/perbarui dengan upsert deterministik agar submit ganda tidak membuat baris ganda.
    const { error: saveError } = await supabase
      .from('exam_results')
      .upsert({
        id: resultId,
        subject_id: subjectId,
        student_name: cleanName,
        class_name: cleanClass,
        score: evaluationSummary.finalScore,
        total_earned: evaluationSummary.totalEarned,
        total_max: evaluationSummary.totalMax,
        answers: finalAnswers,
        submitted_at: effectiveSubmittedIso,
        violation_count: effectiveViolation
      }, { onConflict: 'id' });

    if (saveError) {
      console.error('Gagal menyimpan hasil ujian:', saveError.message);
    }

    if (existing && existing.length > 1) {
      const dupIds = existing.slice(1).map((r: any) => r.id);
      await supabase.from('exam_results').delete().in('id', dupIds);
    }

    return NextResponse.json({
      success: true,
      evaluation: evaluationSummary,
      result: resultPayload
    });
  } catch (err: any) {
    console.error('Server side submit exam error:', err);
    return NextResponse.json(
      { error: err.message || 'Gagal memproses penilaian ujian di server.' },
      { status: 500 }
    );
  }
}
