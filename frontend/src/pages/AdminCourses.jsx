import React, { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { api, message } from '../api/client.js';
import {
  Badge, Button, Card, Empty, ErrorBox, Input, Loading, Modal,
  Select, SuccessBox, Textarea, useResource,
} from '../components/UI.jsx';
import { t } from '../lib/i18n.js';
import { LEVELS } from '../lib/learning.js';

function CourseForm({ course, languages, busy, error, onSubmit, onCancel }) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <ErrorBox>{error}</ErrorBox>
      <ErrorBox onRetry={languages.reload}>{languages.error}</ErrorBox>
      <Input label={t('Tên khóa học')} name="title" defaultValue={course?.title} maxLength={150} required />
      <div className="grid gap-4 sm:grid-cols-3">
        {languages.data ? (
          <Select label={t('Ngôn ngữ')} name="language_code" defaultValue={course?.language_code ?? ''} required>
            <option value="">{t('Chọn ngôn ngữ')}</option>
            {languages.data.items.map((item) => (
              <option key={item.code} value={item.code}>{t(item.name)}</option>
            ))}
          </Select>
        ) : <Input label={t('Ngôn ngữ')} disabled />}
        <Select label={t('CEFR')} name="level" defaultValue={course?.level ?? 'A1'}>
          {LEVELS.map(({ code }) => <option key={code} value={code}>{code}</option>)}
        </Select>
        <Input label={t('Giá (VND)')} name="price" type="number" min="0" max="1000000000" step="1"
          defaultValue={course?.price ?? 0} required />
      </div>
      <Textarea label={t('Mô tả khóa học')} name="description" defaultValue={course?.description}
        rows={3} maxLength={5000} required />
      <Textarea label={t('Điều kiện đầu vào')} name="prerequisites" defaultValue={course?.prerequisites}
        rows={2} maxLength={2000} />
      <Textarea label={t('Mục tiêu học tập')} name="learning_goals" defaultValue={course?.learning_goals}
        rows={2} maxLength={2000} />
      <div className="flex flex-wrap gap-2">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>{t('Hủy thao tác')}</Button>
        )}
        <Button type="submit" busy={busy} disabled={!languages.data}>
          {course ? <Save size={16} /> : <Plus size={16} />}
          {t(course ? 'Lưu thay đổi khóa học' : 'Tạo khóa học')}
        </Button>
      </div>
    </form>
  );
}

export default function AdminCourses({ catalog, onDeleted }) {
  const languages = useResource('/api/languages');
  const heading = useRef(null);
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    if (notice?.changed) heading.current?.focus();
  }, [notice]);

  function selectAction(next) {
    if (busy) return;
    setError('');
    setAction(next);
  }

  async function saveCourse(event, course) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    setNotice(null);
    try {
      const result = await api(course ? `/api/courses/${course.id}` : '/api/courses', {
        method: course ? 'PUT' : 'POST',
        body: { ...values, price: Number(values.price), currency: 'VND' },
      });
      const { id, title } = result.course;
      setNotice({
        key: course ? 'Đã cập nhật khóa học “{0}”.' : 'Đã tạo khóa học “{0}” (ID {1}).',
        values: [title, id],
        changed: Boolean(course),
      });
      if (course) setAction(null);
      else form.reset();
      catalog.reload();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  async function deleteCourse(event) {
    event.preventDefault();
    if (busy) return;
    const { id, title } = action.course;
    setBusy(true);
    setError('');
    setNotice(null);
    try {
      await api(`/api/courses/${id}`, { method: 'DELETE' });
      setNotice({ key: 'Đã xóa khóa học “{0}” khỏi danh mục.', values: [title], changed: true });
      setAction(null);
      onDeleted(id);
      catalog.reload();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="mb-5 text-xl font-bold">{t('Tạo khóa học')}</h2>
        <CourseForm languages={languages} busy={busy} error={!action && error} onSubmit={saveCourse} />
      </Card>
      <SuccessBox>{notice && t(notice.key, notice.values)}</SuccessBox>
      <Card>
        <h2 ref={heading} tabIndex={-1} className="mb-4 text-lg font-bold">{t('Danh mục hiện có')}</h2>
        {catalog.loading && <Loading />}
        {catalog.data?.items.length === 0 && <Empty compact>{t('Chưa có khóa học trong danh mục.')}</Empty>}
        <ul className="divide-y divide-border">
          {catalog.data?.items.map((course) => (
            <li key={course.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {course.title}
                </span>
                <Badge tone="blue">{course.level} · ID {course.id}</Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" aria-label={t('Sửa khóa học {0}', [course.title])}
                  onClick={() => selectAction({ type: 'edit', course })} disabled={busy}>
                  <Pencil size={16} />{t('Sửa khóa học')}
                </Button>
                <Button type="button" variant="secondary" className="text-error" aria-label={t('Xóa khóa học {0}', [course.title])}
                  onClick={() => selectAction({ type: 'delete', course })} disabled={busy}>
                  <Trash2 size={16} />{t('Xóa khóa học')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Modal open={Boolean(action)} title={action?.type === 'delete' ? 'Xóa khóa học' : 'Sửa khóa học'}
        onClose={() => selectAction(null)}>
        {action?.type === 'edit' && (
          <CourseForm key={action.course.id} course={action.course} languages={languages} busy={busy} error={error}
            onSubmit={(event) => saveCourse(event, action.course)} onCancel={() => selectAction(null)} />
        )}
        {action?.type === 'delete' && (
          <form className="space-y-4" onSubmit={deleteCourse}>
            <p className="font-semibold break-words">{t('Xóa khóa học “{0}” khỏi danh mục?', [action.course.title])}</p>
            <p className="text-sm text-muted">{t('Khóa học sẽ ngừng nhận đăng ký mới. Người đã đăng ký vẫn học tiếp được.')}</p>
            <ErrorBox>{error}</ErrorBox>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => selectAction(null)} disabled={busy}>
                {t('Hủy thao tác')}
              </Button>
              <Button type="submit" variant="danger" busy={busy}>{t('Xóa khóa học')}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
