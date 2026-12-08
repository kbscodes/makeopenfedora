/// <reference types="vite/client" />

import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import CourseRosterDialog from './CourseRosterDialog'
import { previewImport } from './rosterPreview'
import type { ImportResult, Member } from './rosterPreview'
import './CoursesPage.css'

type Role = 'STUDENT' | 'TA' | 'INSTRUCTOR'
type Course = { id: number; name: string; classCode: string; role: Role; archived: boolean }
type CourseList = { canCreate: boolean; courses: Course[] }
type CourseAction = 'create' | 'join'

const startInPreview = import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === '1'

const previewCourse: Course = {
  id: -1, name: 'Introduction to Computing', classCode: 'INTRO101', role: 'STUDENT', archived: false,
}

const sampleInstructor: Member = {
  id: -1, name: 'Preview Instructor', email: 'instructor@example.test', studentId: null, role: 'INSTRUCTOR',
}
const sampleStudent: Member = {
  id: -2, name: 'Preview Student', email: 'student@example.test', studentId: null, role: 'STUDENT',
}
const instructorPreviewCourse: Course = {
  id: 1, name: 'Sample Course', classCode: 'ROSTER101', role: 'INSTRUCTOR', archived: false,
}

async function readResponse<T>(response: Response): Promise<T> {
  if (response.ok) return response.json()
  const problem = await response.json().catch(() => null)
  throw new Error(problem?.detail ?? 'The course request failed. Please try again.')
}

function CoursesPage() {
  const [account, setAccount] = useState<CourseList | null>(null)
  const [preview, setPreview] = useState(startInPreview)
  const [previewRole, setPreviewRole] = useState<'STUDENT' | 'INSTRUCTOR'>('INSTRUCTOR')
  const [previewCourses, setPreviewCourses] = useState<Course[]>([instructorPreviewCourse])
  const [previewRosters, setPreviewRosters] = useState<Record<number, Member[]>>({})
  const [roster, setRoster] = useState<{ course: Course; mode: 'upload' | 'view' } | null>(null)
  const [archived, setArchived] = useState(false)
  const [action, setAction] = useState<CourseAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [pageError, setPageError] = useState('')
  const [formError, setFormError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (startInPreview) return
    const controller = new AbortController()
    fetch('/api/courses', { signal: controller.signal }).then(async response => {
      if (response.status === 401) {
        if (import.meta.env.DEV) setPreview(true)
        else setPageError('Sign-in is required to access courses.')
      } else {
        setAccount(await readResponse<CourseList>(response))
      }
    }).catch(error => {
      if (controller.signal.aborted) return
      if (import.meta.env.DEV && error instanceof TypeError) setPreview(true)
      else setPageError(error.message)
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal()
  }, [action])

  const courses = preview ? previewCourses.filter(course => course.role === previewRole) : account?.courses ?? []
  const canCreate = preview ? previewRole === 'INSTRUCTOR' : account?.canCreate ?? false
  const enabled = preview || account !== null
  const visibleCourses = courses.filter(course => course.archived === archived)

  function membersInPreview(courseId: number): Member[] {
    const members = previewRosters[courseId] ?? [sampleInstructor]
    const joined = previewCourses.some(course => course.id === courseId && course.role === 'STUDENT')
    return joined && !members.some(member => member.email === sampleStudent.email) ? [...members, sampleStudent] : members
  }

  async function loadRoster(courseId: number, signal: AbortSignal) {
    if (preview) return membersInPreview(courseId)
    return readResponse<Member[]>(await fetch('/api/courses/' + courseId + '/roster', { signal }))
  }

  async function uploadRoster(courseId: number, file: File) {
    if (preview) {
      const allMembers = [sampleInstructor, sampleStudent, ...Object.values(previewRosters).flat()]
      const { members, result } = await previewImport(file, membersInPreview(courseId), allMembers)
      if (!result.invalidRecords.length) setPreviewRosters(previous => ({ ...previous, [courseId]: members }))
      return result
    }
    const data = new FormData()
    data.set('file', file)
    const response = await fetch('/api/courses/' + courseId + '/roster/import', { method: 'POST', body: data })
    if (response.status === 400) {
      const summary = await response.clone().json().catch(() => null)
      if (Array.isArray(summary?.invalidRecords)) return summary as ImportResult
    }
    return readResponse<ImportResult>(response)
  }

  function openForm(nextAction: CourseAction) {
    setFormError('')
    setAction(nextAction)
  }

  function closeForm() {
    dialog.current?.close()
  }

  function saveCourse(course: Course) {
    function update(items: Course[]) {
      return [...items.filter(item => item.id !== course.id || (preview && item.role !== course.role)), course]
        .sort((left, right) => left.name.localeCompare(right.name) || left.id - right.id)
    }

    if (preview) setPreviewCourses(update)
    else setAccount(previous => previous && { ...previous, courses: update(previous.courses) })
  }

  // Preview actions only update React state. Authenticated actions always use the API.
  async function submitCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action || busy) return
    const fields = new FormData(event.currentTarget)
    const classCode = String(fields.get('classCode')).trim().toUpperCase()
    const name = String(fields.get('name') ?? '').trim()
    setBusy(true)
    setFormError('')
    try {
      let course: Course
      if (preview) {
        if (action === 'create') {
          if (!name) throw new Error('Enter a course name.')
          if (classCode === previewCourse.classCode || previewCourses.some(item => item.classCode === classCode)) {
            throw new Error('This class code is already in use.')
          }
          course = { id: Math.max(0, ...previewCourses.map(item => item.id)) + 1, name, classCode, role: 'INSTRUCTOR', archived: false }
        } else {
          const matchingCourse = [previewCourse, ...previewCourses].find(item => item.classCode === classCode)
          if (!matchingCourse) throw new Error('Class code was not found.')
          if (previewCourses.some(item => item.id === matchingCourse.id && item.role === previewRole)) {
            throw new Error('You already belong to this course.')
          }
          if (matchingCourse.archived) throw new Error('This course is archived.')
          course = { ...matchingCourse, role: 'STUDENT' }
        }
      } else {
        const response = await fetch(action === 'create' ? '/api/courses' : '/api/courses/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'create' ? { name, classCode } : { classCode }),
        })
        course = await readResponse<Course>(response)
      }
      saveCourse(course)
      setArchived(false)
      closeForm()
    } catch (error) {
      setFormError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function changeArchiveStatus(course: Course) {
    setBusy(true)
    setPageError('')
    try {
      if (preview) {
        setPreviewCourses(previous => previous.map(item =>
          item.id === course.id ? { ...item, archived: !course.archived } : item))
      } else {
        const response = await fetch('/api/courses/' + course.id + (course.archived ? '/restore' : '/archive'), {
          method: 'PATCH',
        })
        saveCourse(await readResponse<Course>(response))
      }
    } catch (error) {
      setPageError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="courses-page">
      <header className="courses-brand">
        <img src="/Logo.png" alt="" />
        <span>makeopenfedora</span>
      </header>
      <section className="courses-panel" aria-labelledby="courses-title">
        <div className="courses-heading">
          <h1 id="courses-title">{archived ? 'Archived Courses' : 'Courses'}</h1>
          {enabled && !archived && (
            <div className="course-actions">
              {canCreate && !preview && <button onClick={() => openForm('join')} disabled={busy}>Join Course</button>}
              <button className="course-primary course-plus" onClick={() => openForm(canCreate ? 'create' : 'join')}
                aria-label={canCreate ? 'Create Course' : 'Add Course'} disabled={busy}>+</button>
            </div>
          )}
        </div>
        {preview && (
          <label className="course-preview">
            Development preview
            <select value={previewRole} disabled={busy}
              onChange={event => setPreviewRole(event.target.value === 'INSTRUCTOR' ? 'INSTRUCTOR' : 'STUDENT')}>
              <option value="INSTRUCTOR">Instructor</option>
              <option value="STUDENT">Student</option>
            </select>
            {previewRole === 'STUDENT' && <span>Try class code INTRO101.</span>}
          </label>
        )}
        {enabled && (
          <button className="course-view-toggle" onClick={() => setArchived(!archived)}>
            {archived ? 'Back to Courses' : 'Archived Courses'}
          </button>
        )}
        {pageError && <p role="alert">{pageError}</p>}
        {import.meta.env.DEV && !enabled && pageError && (
          <button onClick={() => { setPageError(''); setPreview(true) }}>Open Development Preview</button>
        )}
        {!enabled && !pageError && <p role="status">Loading courses…</p>}
        {enabled && visibleCourses.length === 0 && <p>{archived ? 'No archived courses.' : 'No courses yet.'}</p>}
        <div className="course-grid">
          {visibleCourses.map(course => (
            <article className="course-card" key={course.id}>
              <h2>{course.name}</h2>
              <p>Class code <strong>{course.classCode}</strong></p>
              <p>Role <strong>{course.role}</strong></p>
              {course.role === 'INSTRUCTOR' && (
                <div className="course-card-actions">
                  {!course.archived && (
                    <button onClick={() => setRoster({ course, mode: 'upload' })} disabled={busy}>Upload Roster</button>
                  )}
                  <button onClick={() => setRoster({ course, mode: 'view' })} disabled={busy}>View Roster</button>
                  <button onClick={() => void changeArchiveStatus(course)} disabled={busy}>
                    {course.archived ? 'Restore Course' : 'Archive Course'}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
      {roster && (
        <CourseRosterDialog mode={roster.mode} name={roster.course.name}
          onClose={() => setRoster(null)}
          load={signal => loadRoster(roster.course.id, signal)}
          upload={file => uploadRoster(roster.course.id, file)} />
      )}
      {action && (
        <dialog ref={dialog} className="course-dialog" aria-labelledby="course-form-title"
          onClose={() => setAction(null)} onCancel={event => { if (busy) event.preventDefault() }}>
          <form onSubmit={submitCourse}>
            <div className="courses-heading">
              <h2 id="course-form-title">{action === 'create' ? 'Create Course' : 'Add Course'}</h2>
              <button type="button" aria-label="Close" onClick={closeForm} disabled={busy}>×</button>
            </div>
            {action === 'create' && <label>Course Name<input name="name" maxLength={255} required /></label>}
            <label>Class Code<input name="classCode" maxLength={50} pattern="[A-Za-z0-9_\-]+" required /></label>
            {formError && <p role="alert">{formError}</p>}
            <div className="course-actions">
              <button type="button" onClick={closeForm} disabled={busy}>Cancel</button>
              <button type="submit" className="course-primary" disabled={busy}>
                {action === 'create' ? 'Create Course' : 'Join Course'}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </main>
  )
}

export default CoursesPage
