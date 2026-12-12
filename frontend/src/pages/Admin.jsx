import { t } from '../lib/i18n.js';
import React, { useState } from 'react';
import {
  BookOpen,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Trophy,
} from 'lucide-react';
import { api, message } from '../api/client.js';
import AdminCourses from './AdminCourses.jsx';
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Input,
  Loading,
  Modal,
  PageTitle,
  Select,
  SuccessBox,
  Textarea,
  cx,
  useResource,
} from '../components/UI.jsx';
const emptyLesson = () => ({
  title: '',
  position: '',
  theory: '',
  vocabulary: [],
  grammar: [],
  practice: [],
  quiz_id: '',
});
const lessonBody = (lesson) => ({
  title: lesson.title,
  position: Number(lesson.position),
  theory: lesson.theory,
  vocabulary: lesson.vocabulary,
  grammar: lesson.grammar,
  practice: lesson.practice,
  quiz_id: lesson.quiz_id ? Number(lesson.quiz_id) : null,
});
const makeQuestion = () => ({
  kind: 'single_choice',
  prompt: '',
  options: [
    {
      id: 'a',
      text: '',
    },
    {
      id: 'b',
      text: '',
    },
  ],
  correct_answer: '',
  points: 1,
});
function ArrayEditor({ title, items, onChange, blank, children, max = 30 }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold">{t(title)}</h3>
        <Button
          type="button"
          variant="soft"
          disabled={items.length >= max}
          className="px-3"
          onClick={() => onChange([...items, blank()])}
        >
          <Plus size={14} />
          {t('Thêm')}
        </Button>
      </div>
      {t(
        items.map((item, index) => (
          <div key={index} className="space-y-3 rounded-xl bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">
                {t(title)} {t(index + 1)}
              </span>
              <button
                type="button"
                aria-label={t('Bỏ {0} {1} khỏi bản nháp', {
                  0: title,
                  1: index + 1,
                })}
                onClick={() => onChange(items.filter((_, i) => i !== index))}
                className="rounded-lg p-2 text-error hover:bg-red-50"
              >
                <Trash2 size={16} />
              </button>
            </div>
            {t(
              children(
                item,
                (field, value) =>
                  onChange(
                    items.map((row, i) =>
                      i === index
                        ? {
                            ...row,
                            [field]: value,
                          }
                        : row,
                    ),
                  ),
                index,
              ),
            )}
          </div>
        )),
      )}
      {t(
        !items.length && (
          <p className="text-xs text-muted">{t('Chưa thêm nội dung.')}</p>
        ),
      )}
    </section>
  );
}
function ContentDeleteDialog({ title, name, description, open, busy, error, onClose, onDelete }) {
  return (
    <Modal open={open} title={title} onClose={() => { if (!busy) onClose(); }}>
      <p className="font-semibold [overflow-wrap:anywhere]">{name}</p>
      <p className="my-3 text-sm text-muted">{description}</p>
      <ErrorBox>{error}</ErrorBox>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{t('Hủy thao tác')}</Button>
        <Button type="button" variant="danger" busy={busy} onClick={onDelete}>{title}</Button>
      </div>
    </Modal>
  );
}

function LessonEditor({ courseId, lessonList, quizzes, onSaved }) {
  const lessons = lessonList.data?.items ?? [];
  const availableQuizzes = quizzes.data?.items ?? [];
  const nextPosition = Math.max(0, ...lessons.map(({ position }) => position)) + 1;
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(emptyLesson);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadedId, setLoadedId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const selectedQuiz = availableQuizzes.find((item) => item.id === Number(draft.quiz_id));
  function update(field, value) {
    setDraft((current) => ({
      ...current,
      [field]: value,
    }));
  }
  async function load(id) {
    setSelected(id);
    setLoadedId('');
    setError('');
    setNotice('');
    if (!id) {
      setDraft(emptyLesson());
      return;
    }
    setLoading(true);
    try {
      const result = await api(`/api/lessons/${id}`);
      setDraft({
        ...lessonBody(result.lesson),
        quiz_id: result.lesson.saved_quiz_id || result.lesson.quiz_id || '',
      });
      setLoadedId(id);
    } catch (error) {
      setError(message(error));
    } finally {
      setLoading(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (saving || !quizzes.data || (selected && loadedId !== selected)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api(
        selected
          ? `/api/lessons/${selected}`
          : `/api/courses/${courseId}/lessons`,
        {
          method: selected ? 'PUT' : 'POST',
          body: lessonBody({ ...draft, position: draft.position || nextPosition, quiz_id: selectedQuiz?.id }),
        },
      );
      setNotice(
        `Đã lưu bài học “${result.lesson.title}” (ID ${result.lesson.id}).`,
      );
      if (!selected) setDraft(emptyLesson());
      if (!selectedQuiz) update('quiz_id', '');
      onSaved();
    } catch (error) {
      setError(message(error));
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (saving) return;
    setSaving(true);
    setDeleteError('');
    try {
      await api(`/api/lessons/${selected}`, { method: 'DELETE' });
      const title = draft.title;
      await load('');
      setDeleteOpen(false);
      setNotice(t('Đã xóa bài học “{0}”.', [title]));
      onSaved();
    } catch (failure) {
      setDeleteError(message(failure));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card>
      <h2 className="mb-5 text-xl font-bold">{t('Nội dung bài học')}</h2>
      <Select
        label={t('Chọn bài học để sửa')}
        value={selected}
        disabled={saving || loading || !lessonList.data}
        onChange={(event) => load(event.target.value)}
      >
        <option value="">{t('+ Tạo bài học mới')}</option>
        {t(
          lessons.map((item) => (
            <option key={item.id} value={item.id}>
              {t(item.position)}. {t(item.title)}
            </option>
          )),
        )}
      </Select>
      <ErrorBox onRetry={selected && loadedId !== selected ? () => load(selected) : undefined}>{t(error)}</ErrorBox>
      <SuccessBox>{t(notice)}</SuccessBox>
      {t(
        loading ? (
          <Loading />
        ) : selected && loadedId !== selected ? (
          <p className="mt-4 text-sm text-muted">
            {t('Chưa tải được bài học. Chọn lại để thử lại.')}
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-5">
            <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
              <Input
                label={t('Tên bài học')}
                value={draft.title}
                onChange={(event) => update('title', event.target.value)}
                required
                maxLength={150}
              />
              <Input
                label={t('Thứ tự bài')}
                type="number"
                min="1"
                value={draft.position}
                placeholder={selected ? undefined : String(nextPosition)}
                onChange={(event) => update('position', event.target.value)}
                required={Boolean(selected)}
              />
            </div>
            <Textarea
              label={t('Theory / Lý thuyết')}
              rows={6}
              value={draft.theory}
              onChange={(event) => update('theory', event.target.value)}
              maxLength={20000}
              required
            />
            <ArrayEditor
              title={t('Từ vựng')}
              items={draft.vocabulary}
              max={100}
              onChange={(value) => update('vocabulary', value)}
              blank={() => ({
                term: '',
                ipa: '',
                meaning: '',
                example: '',
              })}
            >
              {t((word, set) => (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label={t('Từ / cụm từ')}
                      value={word.term}
                      onChange={(event) => set('term', event.target.value)}
                      required
                      maxLength={150}
                    />
                    <Input
                      label={t('Phiên âm IPA')}
                      value={word.ipa}
                      onChange={(event) => set('ipa', event.target.value)}
                      maxLength={200}
                    />
                  </div>
                  <Input
                    label={t('Nghĩa')}
                    value={word.meaning}
                    onChange={(event) => set('meaning', event.target.value)}
                    required
                    maxLength={1000}
                  />
                  <Input
                    label={t('Câu ví dụ')}
                    value={word.example}
                    onChange={(event) => set('example', event.target.value)}
                    required
                    maxLength={1000}
                  />
                </>
              ))}
            </ArrayEditor>
            <ArrayEditor
              title={t('Ngữ pháp')}
              items={draft.grammar}
              onChange={(value) => update('grammar', value)}
              blank={() => ({
                pattern: '',
                explanation: '',
                examples: [''],
              })}
            >
              {t((item, set) => (
                <>
                  <Input
                    label={t('Cấu trúc')}
                    value={item.pattern}
                    onChange={(event) => set('pattern', event.target.value)}
                    required
                    maxLength={500}
                  />
                  <Textarea
                    label={t('Giải thích')}
                    rows={2}
                    value={item.explanation}
                    onChange={(event) => set('explanation', event.target.value)}
                    required
                    maxLength={2000}
                  />
                  <Textarea
                    label={t('Các ví dụ (mỗi dòng một câu, tối đa 20)')}
                    value={item.examples.join('\n')}
                    onChange={(event) =>
                      set('examples', event.target.value.split('\n'))
                    }
                    required
                  />
                </>
              ))}
            </ArrayEditor>
            <ArrayEditor
              title={t('Tự luyện')}
              items={draft.practice}
              onChange={(value) => update('practice', value)}
              blank={() => ({
                prompt: '',
                example: '',
              })}
            >
              {t((item, set) => (
                <>
                  <Textarea
                    label={t('Đề bài tự luyện')}
                    value={item.prompt}
                    onChange={(event) => set('prompt', event.target.value)}
                    required
                    maxLength={2000}
                  />
                  <Textarea
                    label={t('Gợi ý / ví dụ')}
                    value={item.example}
                    onChange={(event) => set('example', event.target.value)}
                    maxLength={2000}
                  />
                </>
              ))}
            </ArrayEditor>
            <Select
              label={t('Bài kiểm tra của bài học')}
              value={selectedQuiz?.id ?? ''}
              disabled={!quizzes.data || saving}
              onChange={(event) => update('quiz_id', event.target.value)}
              hint={t('Chọn theo tên để hiện nút Làm bài kiểm tra ở cuối bài học.')}
            >
              <option value="">{t('Không gắn bài kiểm tra')}</option>
              {availableQuizzes.map((quiz) => <option key={quiz.id} value={quiz.id}>{quiz.title}</option>)}
            </Select>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" busy={saving} disabled={!quizzes.data || !lessonList.data}>
                <Save size={16} />
                {t(selected ? 'Lưu thay đổi bài học' : 'Tạo bài học')}
              </Button>
              {selected && (
                <Button type="button" variant="danger" disabled={saving} onClick={() => {
                  setDeleteError('');
                  setDeleteOpen(true);
                }}><Trash2 size={16} />{t('Xóa bài học')}</Button>
              )}
            </div>
          </form>
        ),
      )}
      <ContentDeleteDialog title={t('Xóa bài học')} name={draft.title}
        description={t('Bài học sẽ biến mất khỏi khóa học. Hệ thống giữ dữ liệu hoàn thành đã ghi nhận.')}
        open={deleteOpen} busy={saving} error={deleteError} onClose={() => setDeleteOpen(false)} onDelete={remove} />
    </Card>
  );
}
function QuizEditor({ courseId, lessons, quizzes, onSaved }) {
  const [selected, setSelected] = useState('');
  const [loadedId, setLoadedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState([makeQuestion()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const linkedLessons = lessons.filter((lesson) => lesson.quiz_id === Number(selected));

  async function load(id) {
    setSelected(id);
    setLoadedId('');
    setError('');
    setNotice('');
    if (!id) {
      setTitle('');
      setQuestions([makeQuestion()]);
      return;
    }
    setLoading(true);
    try {
      const { quiz } = await api(`/api/quizzes/admin/${id}`);
      setTitle(quiz.title);
      setQuestions(quiz.questions.map(({ kind, prompt, options, correct_answer, points }) => ({
        kind, prompt, options, correct_answer, points,
      })));
      setLoadedId(id);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setLoading(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || (selected && loadedId !== selected)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { quiz } = await api(selected ? `/api/quizzes/${selected}` : '/api/quizzes', {
        method: selected ? 'PUT' : 'POST',
        body: {
          course_id: Number(courseId),
          title,
          questions: questions.map((item) => ({
            ...item,
            points: Number(item.points),
          })),
        },
      });
      setTitle(quiz.title);
      setSelected(String(quiz.id));
      setLoadedId(String(quiz.id));
      setNotice(t('Đã lưu bài kiểm tra “{0}”.', [quiz.title]));
      onSaved();
    } catch (error) {
      setError(message(error));
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (saving) return;
    setSaving(true);
    setDeleteError('');
    try {
      await api(`/api/quizzes/${selected}`, { method: 'DELETE' });
      await load('');
      setDeleteOpen(false);
      setNotice(t('Đã xóa bài kiểm tra “{0}”.', [title]));
      onSaved();
    } catch (failure) {
      setDeleteError(message(failure));
    } finally {
      setSaving(false);
    }
  }

  function updateOptions(question, options) {
    setQuestions((current) => current.map((item) => item === question ? {
      ...item,
      options,
      correct_answer: options.some((option) => option.id === item.correct_answer) ? item.correct_answer : '',
    } : item));
  }
  return (
    <Card>
      <h2 className="mb-5 text-xl font-bold">{t('Quản lý bài kiểm tra')}</h2>
      <Select label={t('Chọn bài kiểm tra để sửa')} value={selected} disabled={saving || loading || !quizzes.data}
        onChange={(event) => load(event.target.value)}>
        <option value="">{t('+ Tạo bài kiểm tra mới')}</option>
        {quizzes.data?.items.map((quiz) => <option key={quiz.id} value={quiz.id}>{quiz.title}</option>)}
      </Select>
      <ErrorBox onRetry={selected && loadedId !== selected ? () => load(selected) : undefined}>{t(error)}</ErrorBox>
      <SuccessBox>{t(notice)}</SuccessBox>
      {loading ? <Loading /> : (!selected || loadedId === selected) && (
      <form onSubmit={submit} className="mt-6 space-y-5">
        <Input
          label={t('Tên Quiz')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          maxLength={150}
        />
        <p className="text-sm text-muted">
          {linkedLessons.length ? `${t('Đang gắn với')} · ${linkedLessons.map((lesson) => lesson.title).join(', ')}`
            : t('Sau khi lưu, vào mục Bài học và chọn tên bài kiểm tra để gắn vào bài học.')}
        </p>
        <ArrayEditor
          title={t('Câu hỏi')}
          items={questions}
          max={100}
          onChange={setQuestions}
          blank={makeQuestion}
        >
          {t((item, set) => (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label={t('Loại câu hỏi')}
                  value={item.kind}
                  onChange={(event) => {
                    const kind = event.target.value;
                    setQuestions((current) =>
                      current.map((row) =>
                        row === item
                          ? {
                              ...row,
                              kind,
                              correct_answer: '',
                              options:
                                kind === 'fill_blank'
                                  ? []
                                  : [
                                      {
                                        id: 'a',
                                        text: '',
                                      },
                                      {
                                        id: 'b',
                                        text: '',
                                      },
                                    ],
                            }
                          : row,
                      ),
                    );
                  }}
                >
                  <option value="single_choice">
                    {t('Trắc nghiệm một đáp án')}
                  </option>
                  <option value="fill_blank">{t('Điền từ')}</option>
                </Select>
                <Input
                  label={t('Điểm câu hỏi')}
                  type="number"
                  min="1"
                  max="10"
                  value={item.points}
                  onChange={(event) => set('points', event.target.value)}
                  required
                />
              </div>
              <Textarea
                label={t('Nội dung câu hỏi')}
                value={item.prompt}
                onChange={(event) => set('prompt', event.target.value)}
                required
                maxLength={5000}
              />
              {t(
                item.kind === 'single_choice' && (
                  <ArrayEditor
                    title={t('Lựa chọn')}
                    items={item.options}
                    max={6}
                    onChange={(value) => updateOptions(item, value)}
                    blank={() => ({
                      id: [...'abcdefg'].find((id) => !item.options.some((option) => option.id === id)),
                      text: '',
                    })}
                  >
                    {t((option, setOption) => (
                      <div className="grid gap-3 sm:grid-cols-[80px_1fr]">
                        <Input
                          label={t('Mã')}
                          value={option.id}
                          onChange={(event) =>
                            setOption('id', event.target.value)
                          }
                          maxLength={30}
                          required
                        />
                        <Input
                          label={t('Nội dung lựa chọn')}
                          value={option.text}
                          onChange={(event) =>
                            setOption('text', event.target.value)
                          }
                          maxLength={2000}
                          required
                        />
                      </div>
                    ))}
                  </ArrayEditor>
                ),
              )}
              {t(
                item.kind === 'single_choice' ? (
                  <Select
                    label={t('Đáp án đúng')}
                    value={item.correct_answer}
                    onChange={(event) =>
                      set('correct_answer', event.target.value)
                    }
                    required
                  >
                    <option value="">{t('Chọn mã đáp án')}</option>
                    {t(
                      item.options.map((option, i) => (
                        <option key={i} value={option.id}>
                          {t(option.id)}: {t(option.text)}
                        </option>
                      )),
                    )}
                  </Select>
                ) : (
                  <Input
                    label={t('Đáp án đúng')}
                    value={item.correct_answer}
                    onChange={(event) =>
                      set('correct_answer', event.target.value)
                    }
                    maxLength={1000}
                    required
                  />
                ),
              )}
            </>
          ))}
        </ArrayEditor>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={saving} disabled={!questions.length || !quizzes.data}>
            {selected ? <Save size={16} /> : <Plus size={16} />}
            {t(selected ? 'Lưu thay đổi bài kiểm tra' : 'Tạo Quiz')}
          </Button>
          {selected && (
            <Button type="button" variant="danger" disabled={saving} onClick={() => {
              setDeleteError('');
              setDeleteOpen(true);
            }}><Trash2 size={16} />{t('Xóa bài kiểm tra')}</Button>
          )}
        </div>
      </form>
      )}
      <ContentDeleteDialog title={t('Xóa bài kiểm tra')} name={title}
        description={t('Học viên sẽ không thể làm bài này nữa. Điểm và câu trả lời đã nộp vẫn còn trong lịch sử.')}
        open={deleteOpen} busy={saving} error={deleteError} onClose={() => setDeleteOpen(false)} onDelete={remove} />
    </Card>
  );
}
export default function Admin() {
  const catalog = useResource('/api/courses');
  const [tab, setTab] = useState('courses');
  const [courseId, setCourseId] = useState('');
  const lessons = useResource(
    courseId ? `/api/courses/${courseId}/lessons` : null,
  );
  const quizzes = useResource(courseId ? `/api/quizzes/admin?course_id=${courseId}` : null);
  const tabs = [
    {
      id: 'courses',
      label: 'Courses',
      icon: BookOpen,
    },
    {
      id: 'lessons',
      label: 'Lessons',
      icon: BookOpen,
    },
    {
      id: 'quizzes',
      label: 'Quizzes',
      icon: Trophy,
    },
  ];
  return (
    <>
      <PageTitle
        eyebrow={t('ADMIN WORKSPACE')}
        title={t('Quản trị nội dung')}
        action={
          <Badge tone="purple">
            <ShieldCheck size={13} />
            {t('Admin')}
          </Badge>
        }
      >
        {t(
          'Quản lý khóa học, biên soạn bài học và thiết lập bài kiểm tra.',
        )}
      </PageTitle>
      <div className="mb-6 flex flex-wrap gap-2">
        {t(
          tabs.map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              variant={tab === id ? 'primary' : 'secondary'}
              onClick={() => setTab(id)}
            >
              <Icon size={16} />
              {t(label)}
            </Button>
          )),
        )}
      </div>
      <ErrorBox onRetry={catalog.reload}>{t(catalog.error)}</ErrorBox>
      {t(
        tab === 'courses' ? (
          <AdminCourses catalog={catalog} onDeleted={(id) => {
            if (String(id) === courseId) {
              setCourseId('');
            }
          }} />
        ) : (
          <>
            <Card className="mb-5">
              <Select
                label={t('Khóa học quản trị')}
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
              >
                <option value="">{t('Chọn khóa học')}</option>
                {t(
                  catalog.data?.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(item.title)} · {t(item.level)}
                    </option>
                  )),
                )}
              </Select>
            </Card>
            <ErrorBox onRetry={lessons.reload}>{t(lessons.error)}</ErrorBox>
            <ErrorBox onRetry={quizzes.reload}>{t(quizzes.error)}</ErrorBox>
            {(lessons.loading || quizzes.loading) && <Loading />}
            {!courseId ? (
              <Empty compact>{t('Chọn một khóa học để quản lý nội dung.')}</Empty>
            ) : tab === 'lessons' ? (
              <LessonEditor key={courseId} courseId={courseId} lessonList={lessons} quizzes={quizzes} onSaved={lessons.reload} />
            ) : (
              <QuizEditor key={courseId} courseId={courseId} lessons={lessons.data?.items ?? []} quizzes={quizzes}
                onSaved={() => { quizzes.reload(); lessons.reload(); }} />
            )}
          </>
        ),
      )}
    </>
  );
}
