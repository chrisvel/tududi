# Tasks - Behavior Rules

This document explains how tasks work in tududi from a user behavior perspective (excluding recurring tasks, which are covered in [01-recurring-tasks-behavior.md](01-recurring-tasks-behavior.md)). For technical implementation details, see the backend code in `/backend/modules/tasks/` and `/backend/models/task.js`.

---

## **Task Creation**

### Basic Task Creation

1. **A task requires only a name to be created**
   - All other fields (due date, priority, project, etc.) are optional
   - Task name cannot be empty or just whitespace
   - Tasks are created with "Not Started" status by default

2. **Every task gets a unique identifier (UID)**
   - Used in URLs and API calls
   - Never changes during the task's lifetime
   - Example: `tsk_abc123def456`

3. **Tasks belong to a user**
   - The creator becomes the owner
   - Only the owner (or those with shared access) can view/modify the task
   - Admins can access all tasks

### Quick Capture

4. **Tasks can be created from multiple places:**
   - Main task list (+ button)
   - Today page quick add
   - Inbox (converted from inbox items)
   - Quick capture modal (keyboard shortcut)
   - Telegram bot
   - API

### Opening a Task

- Clicking a task anywhere in the app (lists, Today and the plan, search, notifications, the calendar, the Everyone board, parent links) opens it in the side panel over the current page. Habits still open their own page.
- A task link, `/task/:uid`, opens all tasks with that task in the side panel. The link icon next to a task's title copies it.
- The panel form saves name, description, status, priority, project, area, start, due, tags, assignee, defer until and recurrence together on Update. Subtasks, attachments and comments save as soon as they change. Relations stay on the full task page, which is at `/task/:uid/details`.
- The description is Markdown, with Edit and Preview buttons; a written note opens in preview.
- With a dropdown open, Escape or a click outside closes the dropdown; the panel stays open.

---

## **Task Fields & Properties**

### Name & Description

5. **Task name is the primary identifier**
   - Required field, maximum length varies by database
   - Displayed in lists, calendars, and notifications
   - Can be edited at any time

6. **Task note is for detailed information**
   - Optional text field for longer descriptions
   - Supports Markdown, with Edit and Preview buttons
   - Useful for context, instructions, or reference materials

### Status Lifecycle

7. **Seven status states exist:**
   - **Not Started (0):** Default state, task hasn't been worked on yet
   - **In Progress (1):** Task is actively being worked on
   - **Done (2):** Task is completed
   - **Archived (3):** Task is finished and archived for historical record
   - **Waiting (4):** Task is blocked or waiting on something/someone
   - **Cancelled (5):** Task was abandoned or is no longer needed
   - **Planned (6):** Task is scheduled to be worked on

8. **Status changes affect visibility:**
   - "Done", "Archived", and "Cancelled" remove tasks from active views
   - "In Progress", "Planned", and "Waiting" appear in Today page Planned section
   - Status determines which section of the Today page shows the task

9. **Completion tracking is automatic:**
   - Changing status to "Done" sets `completed_at` timestamp to current time
   - Changing status from "Done" to anything else clears `completed_at`
   - Completed tasks show in "Completed" section of Today page

### Priority Levels

10. **Three priority levels:**
    - **Low (0):** Default priority, no special urgency
    - **Medium (1):** Moderate importance
    - **High (2):** Urgent or critical task

11. **Priority affects sorting:**
    - In most views, tasks are sorted High → Medium → Low
    - Priority is a visual indicator (colored flag icons)
    - Does not affect task behavior, only display order

### Due Dates

12. **Due dates are optional:**
    - Tasks without due dates are considered "someday/maybe"
    - Due dates are stored with date and time
    - Displayed in user's timezone

13. **Due date behavior:**
    - Tasks become "overdue" if due date passes and status is not "Done"
    - Overdue tasks appear in "Overdue" section on Today page
    - Due today tasks appear in "Suggested" section (if not in Planned status)
    - No automatic status changes when due date passes

### Start Date

- **Start date is optional:** when work on the task begins. Pick a day, and optionally a time.
- **Whole-day starts** are stored as the start of that day in the user's timezone; a time is stored as that moment.
- **API:** `start_date` (YYYY-MM-DD) and `start_time` (HH:mm), both in the user's timezone. Changing `start_date` alone drops the time; sending `start_time` alone keeps the day. `start_date: null` clears it.
- **Start cannot be after the due date** in the web UI (a whole-day due date lasts until the end of its day). The API does not enforce this.
- **Different from Defer Until:** the start does not hide the task. It places the task on timelines.

### Defer Until

14. **Defer Until hides tasks until a specific time:**
    - Set a date/time when you want the task to become visible
    - Task is completely hidden from all views until defer time passes
    - Useful for "start this task on Monday" or "remind me in 2 hours"

15. **Defer Until behavior:**
    - System checks every 5 minutes for tasks whose defer time has passed
    - When defer time is reached, task becomes visible in appropriate sections
    - Optional notification sent when task becomes active (configurable)
    - Defer time can be edited or cleared at any time

16. **Defer Until is different from due date:**
    - Defer = "don't show me this until..."
    - Due date = "this needs to be finished by..."
    - A task can have both defer and due date
    - If both exist: task hidden until defer time, then due date determines urgency

---

## **Subtasks**

### Subtask Hierarchy

17. **Tasks can have subtasks (one level deep)**
    - Subtasks are full tasks with all properties (status, priority, due date, etc.)
    - Maximum one level: tasks can have subtasks, but subtasks cannot have their own subtasks
    - Parent-child relationship is tracked via `parent_task_id`

18. **Subtasks are displayed under their parent:**
    - Parent task shows a summary (e.g., "2 of 5 completed")
    - Subtasks can be collapsed/expanded in the UI
    - Subtasks are ordered by `order` field, then creation date

19. **Subtasks have their own lifecycle:**
    - Each subtask has independent status, priority, due date
    - Completing all subtasks doesn't auto-complete the parent
    - Completing the parent doesn't auto-complete subtasks
    - Deleting the parent deletes all subtasks (cascade)
    - A subtask lives in its parent's project, area and goal, however it was added, and moves with the parent when the parent moves

20. **Subtask visibility rules:**
    - Subtasks don't appear in main task lists (only under parent)
    - Subtasks don't show in Today page sections independently
    - Searching for subtasks shows them with parent context
    - Filtering applies to parent tasks, not individual subtasks

### Subtask Ordering

21. **Subtasks can be manually reordered:**
    - Drag-and-drop in the UI updates the `order` field
    - Order is sequential integers (1, 2, 3, etc.)
    - New subtasks are added at the end (highest order + 1)

---

## **Task Relations**

### Linking Tasks

Any task can be linked to another task, in a different project or none, from the **Relations** card on the task detail page (search for a task, pick a type, add).

| You choose | The other task shows |
|------------|----------------------|
| Blocks | Blocked by |
| Blocked by | Blocks |
| Related to | Related to |
| Duplicates | Duplicated by |
| Duplicated by | Duplicates |

- One row is stored per link and the other side is derived, so removing a link from either task removes it for both
- A task cannot be linked to itself, the same link cannot be added twice, and a circular blocking chain (A blocks B blocks A) is refused
- You need edit access to both tasks. Linked tasks you cannot read are not shown, and never reveal their name
- Deleting a task removes its links. Link changes appear in the activity timeline of both tasks

### Blocked Tasks

- A task is **blocked** while any task that blocks it is still open (not done, archived or cancelled). This is derived on read: completing the blocker unblocks the task, with nothing to clear
- Blocked tasks show a "Blocked" badge in lists
- Completing a blocked task is allowed. The UI asks for confirmation first, and the MCP `complete_task` result carries a warning
- Blocked state never hides a task: Today, Upcoming, Next and Inbox are unchanged
- To list them, open `/tasks?type=all&blocked=true`, or `blocked=false` for tasks with no open blocker. The API (`GET /api/tasks?blocked=true`) and the MCP `list_tasks` tool accept the same filter

### API

- `GET /api/task/:uid/relations`
- `POST /api/task/:uid/relations` with `{ "target_uid": "...", "type": "blocks" }`
- `DELETE /api/task/:uid/relations/:relationUid`

Task responses include `is_blocked` and `blocked_by_count`. Names of blockers come only from the relations endpoint, which checks the viewer's access.

---

## **Attachments**

### File Uploads

22. **Tasks can have file attachments:**
    - Multiple files can be attached to a single task
    - File size limit: 10MB per file (configurable via `FILE_UPLOAD_LIMIT_MB` environment variable)
    - Stored in `/uploads/tasks/` directory

23. **Allowed file types:**
    - Any file type can be attached
    - Images (jpg, jpeg, png, gif, webp) and PDFs can be previewed inline, and text files are previewed as plain text
    - Types other than jpg, jpeg, png, gif, webp, pdf, doc, docx, xls, xlsx, txt, md, csv and zip are stored with a neutral `.bin` extension and always served as downloads, so a browser never renders them (e.g. an uploaded `.html` or `.svg` can't run scripts). They keep their original name when downloaded.

24. **Attachment metadata:**
    - Original filename is preserved in database
    - File is renamed on disk for uniqueness (task-[timestamp]-[random].[ext])
    - Each attachment gets a unique UID
    - Attachments track: filename, file size, MIME type, upload date

25. **Attachment management:**
    - Uploaded by task owner or users with write access
    - Can be downloaded by anyone with read access to the task
    - Deleting attachment removes file from disk
    - Deleting task removes all attachments and their files
    - Files on an Inbox item move onto the task when the item is converted to a task

---

## **Project Assignment**

### Linking to Projects

26. **Tasks can belong to a project:**
    - Optional `project_id` field links task to project
    - Tasks without a project are "standalone"
    - Project assignment determines which project view shows the task

27. **Project assignment effects:**
    - Task inherits project's sharing permissions
    - If user has access to project, they have same access to project's tasks
    - Deleting a project can orphan or delete tasks (depends on user choice)
    - Task completion contributes to project's progress metrics

28. **Changing project assignment:**
    - Can move task from one project to another
    - Can remove task from project (makes it standalone)
    - Subtasks inherit parent task's project
    - Changing parent's project doesn't automatically update subtasks

### Goal Assignment

29. **Tasks can be directly assigned to a goal:**
    - Optional `goal_id` field links the task to a specific goal
    - Independent of any project — a task's goal and its project's goal are separate fields
    - Set via the **Goal** card in the Task detail page sidebar (below the Area card)
    - When a goal is deleted, `goal_id` is set to `null` on all tasks that referenced it

30. **Goal assignment effects:**
    - The task appears in the Goal detail page's Tasks section
    - Useful for tracking work-toward-a-goal that doesn't fit inside a project
    - No permission changes — goal access follows the task's normal permissions

---

## **Tags**

### Tagging System

29. **Tasks can have multiple tags:**
    - Tags are flexible labels for categorization
    - Same tag can be used across tasks, notes, and projects
    - Tags are created automatically when first used
    - Tags are case-insensitive and normalized

30. **Tag behavior:**
    - Adding/removing tags doesn't affect task status or visibility
    - Tags enable filtering: "show all tasks with #urgent"
    - Tags appear as clickable chips in the UI
    - Tag autocomplete suggests existing tags while typing

31. **Tag inheritance:**
    - Subtasks have their own independent tags
    - Tags are not inherited from parent task or project
    - Deleting a tag removes it from all tasks (but doesn't delete tasks)

---

## **Task Completion**

### Marking Tasks as Done

32. **Completing a task:**
    - Change status to "Done" (manually or via checkbox)
    - `completed_at` timestamp is set to current time
    - Task moves to "Completed" section on Today page
    - Task disappears from active task lists

33. **Completion behavior for subtasks:**
    - Parent can be completed even if subtasks are not done
    - Subtasks can be completed independently
    - Completing the parent doesn't complete subtasks
    - Progress indicator shows "X of Y completed" for subtasks

34. **Un-completing a task:**
    - Changing status from "Done" to any other status
    - Clears the `completed_at` timestamp
    - Task reappears in active views
    - Task history preserves the completion event

### Completed Task Visibility

35. **Where completed tasks appear:**
    - "Completed" section on Today page (if completed today)
    - Project details page with "Show completed" filter
    - Search results (if specifically queried)
    - Task history and timeline views

36. **Completed tasks are excluded from:**
    - Main task lists by default
    - Today page "Planned" and "Suggested" sections
    - Overdue calculations
    - Upcoming view (future due dates)

---

## **Comments**

1. **Anyone who can read the task can comment** - Read-only collaborators included; no access answers 404
2. **Body** - Plain text, trimmed, up to 10,000 characters. Pasted images show inside the comment and are not listed under Attachments
3. **Replies are one level deep** - You can reply to a comment but not to a reply (`Cannot reply to a reply`)
4. **@mentions** - The composer inserts people you can assign to; mentioned people are stored as person uids and resolved to names when comments are listed
5. **Reactions** - One reaction per person per comment, `like` or `dislike`; sending `null` removes yours. Counts come back as `likes_count` / `dislikes_count` with your own `my_reaction`
6. **Deleting is soft and author-only** - Only the author can delete; the row keeps its place with `deleted_at` set and the body and mentions cleared, and the UI shows a "Comment deleted" placeholder so replies stay in context. Deleted comments cannot be replied to or reacted to
7. **Notifications** (`comment_added`, `mention`, subject to each person's notification preferences, optionally also sent to Telegram):
   - The author of the parent comment gets "replied to your comment"
   - The task owner and the assignee get "commented on <task>"
   - Each mentioned person gets "mentioned you"
   - Nobody is notified twice for one comment, and never for their own comment
   - A failed notification never fails the comment

**Endpoints:** `GET`/`POST /api/task/:uid/comments` (post takes `body`, optional `mentioned_person_uids` and `parent_comment_uid`), `DELETE /api/comment/:uid`, `POST /api/comment/:uid/reaction` (takes `type`), `POST /api/task/:uid/comments/images` (multipart `file`).

---

## **Task Events & History**

### Activity Tracking

37. **Every task change is logged:**
    - Task creation event
    - Status changes
    - Field updates (name, due date, priority, etc.)
    - Assignment to project
    - Tag additions/removals
    - Attachment uploads/deletions

38. **Event data includes:**
    - Event type (created, status_changed, field_updated, etc.)
    - User who made the change
    - Timestamp of the change
    - Old value and new value (for field changes)
    - Additional metadata (source: web, API, Telegram, etc.)

39. **Task timeline:**
    - Events are displayed in chronological order
    - Shows full audit trail of task's lifecycle
    - Useful for understanding when and why changes occurred
    - Cannot be edited or deleted (immutable history)

---

## **Habit Mode**

### Habit Tracking

40. **Tasks can be habit trackers:**
    - `habit_mode` flag enables habit-specific features
    - Different from recurring tasks (habits focus on streak tracking)
    - Example: "Exercise 3 times per week"

41. **Habit properties:** see [Habits](21-habits.md) for the full rules.
    - **Type:** build (do it) or quit (avoid it, e.g. "no sugar")
    - **Goal:** a count per period, or an amount with a unit ("20 pages a day")
    - **Frequency:** daily (optionally on chosen weekdays), weekly, monthly, or every N days
    - **Time of day** and an optional **reminder time**

42. **Habit tracking:**
    - `habit_current_streak` / `habit_best_streak`: consecutive periods that met the goal
    - `habit_strength`: 0-100 score that rises with repetition and dips slowly after a miss
    - `habit_total_completions`: total check-ins (slips for quit habits)
    - `habit_last_completion_at`: when last checked in
    - These are caches, rebuilt from the check-in history in the user's timezone

43. **Habit completion:**
    - Check-ins can carry an amount and a note; a day can be skipped without breaking the streak
    - The current period never breaks a streak while it can still be met
    - Archiving hides a habit and keeps its history

---

## **Task Deletion**

### Deleting Tasks

44. **Deleting a task:**
    - Removes the task from the database
    - Cascade deletes all subtasks
    - Removes all attachments (files deleted from disk)
    - Removes task events/history
    - Removes tag associations (tags themselves remain)

45. **Soft delete is not implemented:**
    - Deletion is permanent (no trash/recycle bin)
    - No undo operation
    - Completed tasks can be archived instead of deleted

46. **Deleting a parent task:**
    - All subtasks are deleted (cannot be orphaned)
    - Warning shown if parent has subtasks
    - User must confirm deletion

47. **Permission to delete:**
    - Only task owner can delete their tasks
    - Users with write access via project sharing can delete
    - Admins can delete any task

---

## **Task Sharing & Permissions**

### Access Control

48. **Tasks inherit permissions from projects:**
    - If a task belongs to a project, anyone with project access has same access to task
    - Access levels: none, read-only (ro), read-write (rw), admin
    - Owner always has full access

49. **Standalone tasks:**
    - Tasks without a project are only visible to owner
    - Cannot be shared directly (must assign to a project to share)
    - Admins can view all tasks regardless of ownership

50. **Permission effects:**
    - **Read-only:** Can view task, cannot edit or delete
    - **Read-write:** Can edit task fields, add subtasks, upload attachments
    - **Admin/Owner:** Can delete task, change project assignment, share

---

## **Task Ordering & Sorting**

### Default Sort Order

51. **Tasks are typically sorted by:**
    1. Priority (High → Medium → Low)
    2. Due date (earliest first, nulls last)
    3. Created date (newest first for same priority/due date)

52. **Custom sorting options:**
    - Name (alphabetical)
    - Status
    - Created date
    - Updated date
    - Manual order (drag-and-drop, for subtasks)
    - Custom (drag-and-drop, see below)

54. **Custom order (drag and drop):**
    - Drag a task row to move it on **All Tasks** (`/tasks`), inside a **project**, and among the **Anytime** tasks on **Today**
    - Dragging under any other sort switches the list to **Custom**, starting from the order that was on screen
    - Each list keeps its own order, per user: moving a task on All Tasks does not move it inside its project, and a shared project can be ordered differently by each member
    - Tasks that were never placed (new ones) show first, newest first
    - With filters, search or paging, only the shown tasks move; the rest keep their places
    - On Today, timed tasks follow the clock; only **Anytime** tasks are dragged, and their order is the day plan's own item order
    - Storage: `user_task_orders` (`user_id`, `task_id`, `scope`, `position`), scope `all` or `project:<project id>`
    - API: `GET /api/tasks/order?scope=all|project&project_uid=...` returns the saved uids; `PUT /api/tasks/order` with `{ scope, project_uid?, task_uids, base_order_by? }` saves a drag; `GET /api/tasks?order_by=custom:asc` sorts All Tasks by it

53. **Grouping options:**
    - By project
    - By status
    - By priority
    - By due date (today, tomorrow, this week, later)
    - By tags

---

## **Task Notifications**

### Notification Types

54. **Tasks trigger notifications for:**
    - Task due soon (based on due date)
    - Task overdue
    - Defer Until time reached
    - **Task assigned to you** — when someone sets `assigned_to` to a person
      linked to your account, you get a `task_assigned` notification (channels
      configurable under the "Task Assigned" preference). An assigned task also
      shows up in your task lists and the "Assigned to me" sidebar view, and you
      can open and complete it, even if you don't otherwise have access to its
      project.

54b. **Who a task can be assigned to:**
    - A task in a project can be assigned to your own people, the project owner and everyone the project is shared with (directly, through an area or goal, or through a group)
    - A task that is not in a project can be assigned to your own people and everyone you share with, are in a group with, or created
    - Assigning to a member notifies them and gives them access to that task. Assigning to a contact (someone without an account) is only a label
    - See [People, Members and Roles](19-people-and-roles.md)

55. **Notification channels:**
    - In-app notifications (navbar indicator)
    - Email (configurable per notification type)
    - Telegram (configurable per notification type)
    - Push notifications (configurable per notification type)

56. **Notification preferences:**
    - User can enable/disable per notification type
    - User can choose which channels for each type
    - Notifications can be dismissed or marked as read
    - Duplicate notifications are prevented (deduplication logic)

---

## **Special Behaviors**

### Task Visibility Rules

57. **A task is hidden from views if:**
    - Defer Until time has not yet passed
    - Status is "Done", "Archived", or "Cancelled" (unless showing completed)
    - User doesn't have permission to view it
    - It's a subtask (only shown under parent)
    - It's a recurring parent template (only instances shown)

58. **Overdue detection:**
    - Task is overdue if: `due_date < now` AND `status != Done/Archived/Cancelled`
    - Overdue tasks appear in "Overdue" section on Today page
    - Overdue count shows in navbar and project metrics
    - No automatic status change occurs

### Task Suggestions

59. **Suggested tasks:**
    - Smart suggestions for tasks to work on (Today page "Suggested" section)

60. **Suggestion algorithm considers:**
    - Due dates (tasks due soon ranked higher)
    - Priority level
    - Project deadlines
    - Task age (older tasks surfaced)
    - Completion patterns (time of day you usually work on similar tasks)

---

## **Key Concepts**

### Task Instance

A single task record in the database with a unique ID and UID. Contains all task properties (name, status, priority, dates, etc.).

### Parent-Child Relationship

Hierarchical link between a parent task and its subtasks. One level deep only. Tracked via `parent_task_id` field.

### Completion Timestamp

The exact date and time when a task's status changed to "Done". Stored in `completed_at` field. Used for filtering "completed today" tasks.

### Task Events

Immutable audit log of all changes to a task. Each event records who changed what, when, and the before/after values.

### Defer Until

A feature that hides a task from all views until a specified date/time. Different from due dates - it's about when to START thinking about the task, not when to FINISH it.

### Task Ownership

The user who created the task owns it by default. Ownership can be transferred via project sharing, but the original `user_id` doesn't change.

### Habit Tracking

A mode that transforms a task into a habit tracker with streak counting, target counts, and flexible scheduling. Useful for building consistent behaviors.

---

## **Related Documentation**

- [Recurring Tasks Behavior](01-recurring-tasks-behavior.md) - How recurring tasks work
- [Today Page Sections](02-today-page-sections.md) - Task filtering and display on Today page
- [Upcoming View](03-upcoming-view.md) - 7-day task preview
- [Projects](06-projects.md) - Project assignment and task organization
- [Tags System](09-tags-system.md) - Tagging and categorization
- [User Management](08-user-management.md) - Permissions and sharing

**Technical Implementation Files:**
- Task model: `/backend/models/task.js`
- Task service: `/backend/modules/tasks/`
- Task completion: `/backend/modules/tasks/operations/completion.js`
- Subtasks: `/backend/modules/tasks/operations/subtasks.js`
- Attachments: `/backend/modules/tasks/attachments.js`
- Task events: `/backend/modules/tasks/taskEventService.js`
- Deferred tasks: `/backend/modules/tasks/deferredTaskService.js`

---

**Document Version:** 1.1.0
**Last Updated:** 2026-09-22
**Audience:** Developers, AI assistants, and end users