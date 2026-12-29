import React, { useEffect, useState, Suspense, lazy } from 'react';
import {
    Routes,
    Route,
    Navigate,
    Outlet,
    useParams,
    useNavigate,
    useLocation,
} from 'react-router-dom';

const NoteRedirect: React.FC = () => {
    const { uidSlug } = useParams<{ uidSlug: string }>();
    const uid = uidSlug?.split('-')[0] || '';
    return <Navigate to={`/notes/${uid}`} replace />;
};
import { useTranslation } from 'react-i18next';
import Login from './components/Login';
import Register from './components/Register';
import ForgotPassword from './components/Auth/ForgotPassword';
import ResetPassword from './components/Auth/ResetPassword';
import SignInLink from './components/Auth/SignInLink';
import OIDCCallback from './components/Auth/OIDCCallback';
import OAuthConsent from './components/OAuth/OAuthConsent';
import { pendingConsentPage } from './utils/oauthService';
import NotFound from './components/Shared/NotFound';
import ProjectDetails from './components/Project/ProjectDetails';
import Projects from './components/Projects';
import AreaDetails from './components/Area/AreaDetails';
import Areas from './components/Areas';
import TagDetails from './components/Tag/TagDetails';
import Tags from './components/Tags';
import GoalDetails from './components/Goal/GoalDetails';
import Goals from './components/Goals';
import Views from './components/Views';
import ViewDetail from './components/ViewDetail';
import Notes from './components/Notes';
import Calendar from './components/Calendar';
import AppearancePage from './components/Appearance/AppearancePage';
import ProfileSettings from './components/Profile/ProfileSettings';
import About from './components/About';
import BackupRestore from './components/Backup/BackupRestore';
import Layout from './Layout';
import SubscriptionGate from './components/Billing/SubscriptionGate';
import DemoEntry from './components/DemoEntry';
const SubscriptionRequired = lazy(
    () => import('./components/Billing/SubscriptionRequired')
);
import { User } from './entities/User';
import { canOpenAccess } from './entities/Role';
import TodayPage from './components/DailyPlan/TodayPage';
import TaskDetails from './components/Task/TaskDetails';
import TaskLinkRedirect from './components/Task/TaskLinkRedirect';
import LoadingScreen from './components/Shared/LoadingScreen';
import InboxItems from './components/Inbox/InboxItems';
import Habits from './components/Habits/Habits';
import HabitDetails from './components/Habits/HabitDetails';
import EisenhowerMatrix from './components/Eisenhower/EisenhowerMatrix';
import KanbanBoard from './components/Kanban/KanbanBoard';
import ProductivityPage from './components/Insights/ProductivityPage';
import ReportsPage from './components/Insights/ReportsPage';
import DailyBriefPage from './components/Insights/DailyBriefPage';
import PeopleList from './components/People/PeopleList';
import PersonDetails from './components/People/PersonDetails';
import EveryoneDashboard from './components/Everyone/EveryoneDashboard';
import Roadmap from './components/Roadmap/Roadmap';
import GroupPage from './components/Groups/GroupPage';
import Templates from './components/Templates/Templates';
import { setCurrentUser as setUserInStorage } from './utils/userUtils';
import type { StarterResult } from './utils/onboardingService';
import { getApiPath, getLocalesPath } from './config/paths';
import { useStore } from './store/useStore';
import { applyColorTheme } from './utils/colorTheme';
import { sanitizeFocus } from './utils/focus';
import { invalidateProfileCache } from './utils/profileService';
import { notifySwSession, notifySwClearCache } from './utils/swUtils';
import { resyncPush } from './utils/pushService';
import { resetSessionState } from './utils/sessionReset';
import {
    clearSharedText,
    hasPendingSharedText,
} from './utils/shareTargetService';
const PublicNotePage = lazy(
    () => import('./components/PublicNote/PublicNotePage')
);
const BlogApp = lazy(() => import('./components/Blog/BlogApp'));
const PlanMyDay = lazy(() => import('./components/DailyPlan/PlanMyDay'));
const Welcome = lazy(() => import('./components/Onboarding/Welcome'));
// Lazy load Tasks component to prevent issues with tags loading
const Tasks = lazy(() => import('./components/Tasks'));
const ProjectHistory = lazy(
    () => import('./components/Project/ProjectHistory')
);
// Declared at module scope: the users page switches tabs through the query
// string, and a lazy component created inside render would remount and
// re-suspend on every navigation.
const AdminUsersPage = lazy(() => import('./components/Admin/AdminUsersPage'));
const AdminMfaRequired = lazy(
    () => import('./components/Admin/AdminMfaRequired')
);

const App: React.FC = () => {
    const { i18n } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    // The hosted superadmin sees a setup prompt instead of the admin panel
    // until two-factor sign-in is on.
    const adminElement = (element: React.ReactElement) =>
        currentUser?.admin_mfa_required ? <AdminMfaRequired /> : element;

    const fetchCurrentUser = async () => {
        try {
            const response = await fetch(getApiPath('current_user'), {
                credentials: 'include',
                headers: {
                    Accept: 'application/json',
                },
            });

            if (!response.ok) {
                if (response.status === 401) {
                    invalidateProfileCache();
                    notifySwClearCache();
                    resetSessionState();
                    setCurrentUser(null);
                    return;
                }
                throw new Error(`Failed to fetch user: ${response.status}`);
            }

            const data = await response.json();
            if (data.user) {
                setCurrentUser(data.user);
                setUserInStorage(data.user);
                notifySwSession(data.user.id);
                resyncPush(data.user.uid);
                useStore
                    .getState()
                    .userSettingsStore.setEisenhowerEnabled(
                        data.user.features?.eisenhower_enabled === true
                    );
                useStore
                    .getState()
                    .userSettingsStore.setKanbanEnabled(
                        data.user.features?.kanban_enabled === true
                    );
                useStore
                    .getState()
                    .userSettingsStore.setHabitsEnabled(
                        data.user.features?.habits_enabled !== false
                    );
                useStore
                    .getState()
                    .userSettingsStore.setCalendarEnabled(
                        data.user.features?.calendar_enabled === true
                    );
                useStore
                    .getState()
                    .userSettingsStore.setHasCollaborators(
                        data.user.has_collaborators === true
                    );
                useStore
                    .getState()
                    .userSettingsStore.setCapabilities(
                        data.user.capabilities ?? null
                    );
                useStore
                    .getState()
                    .userSettingsStore.setRole(data.user.role ?? null);
                useStore
                    .getState()
                    .userSettingsStore.setAiAssistantEnabled(
                        data.user.features?.ai_assistant_enabled === true
                    );
                useStore
                    .getState()
                    .userSettingsStore.setContentBackground(
                        data.user.ui_settings?.appearance?.contentBackground ??
                            null
                    );
                applyColorTheme(data.user.ui_settings?.appearance?.colorTheme);
                useStore
                    .getState()
                    .userSettingsStore.setSidebarVisibleSections(
                        data.user.sidebar_settings?.visibleSections ?? {}
                    );
                useStore.getState().userSettingsStore.setSidebarOrder({
                    linkOrder: data.user.sidebar_settings?.linkOrder,
                    sectionOrder: data.user.sidebar_settings?.sectionOrder,
                });
                useStore
                    .getState()
                    .userSettingsStore.setSidebarWidthPercent(
                        data.user.sidebar_settings?.widthPercent
                    );
                useStore
                    .getState()
                    .userSettingsStore.setFocus(
                        sanitizeFocus(data.user.ui_settings?.focus)
                    );
            } else {
                setCurrentUser(null);
                setUserInStorage(null);
            }
        } catch {
            setCurrentUser(null);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        // Fetch user on mount
        fetchCurrentUser();
    }, []);

    // Listen for login events to update user state
    useEffect(() => {
        const handleUserLoggedIn = (event: CustomEvent) => {
            invalidateProfileCache();
            resetSessionState();
            const user = event.detail;
            setCurrentUser(user);
            setUserInStorage(user);
            // The login payload carries no feature flags or has_collaborators,
            // so re-read the full user; otherwise the sidebar (Calendar, the
            // "Everyone" dashboard, ...) stays wrong until a manual reload.
            fetchCurrentUser();
        };

        window.addEventListener(
            'userLoggedIn',
            handleUserLoggedIn as EventListener
        );
        return () =>
            window.removeEventListener(
                'userLoggedIn',
                handleUserLoggedIn as EventListener
            );
    }, []);

    // Accepting a share invitation or revoking a collaborator changes whether
    // the "Everyone" dashboard applies; re-read the user so its sidebar item
    // appears or disappears without a reload.
    useEffect(() => {
        const refresh = () => fetchCurrentUser();
        window.addEventListener('collaboratorsChanged', refresh);
        return () =>
            window.removeEventListener('collaboratorsChanged', refresh);
    }, []);

    // A share handed over while the session was expired lands on /login, so
    // send the user to the Inbox composer once they're authenticated again
    useEffect(() => {
        if (!currentUser) return;
        if (location.pathname === '/inbox') return;
        if (!hasPendingSharedText()) return;

        navigate('/inbox', { replace: true });
    }, [currentUser, location.pathname, navigate]);

    // An MCP app's consent link opened while signed out went through /login;
    // go back to it once signed in, whichever way the sign-in happened.
    useEffect(() => {
        if (!currentUser) return;
        const consentPage = pendingConsentPage();
        if (!consentPage || location.pathname === '/oauth/consent') return;
        navigate(consentPage, { replace: true });
    }, [currentUser, location.pathname, navigate]);

    // The welcome page is done with: Today opens.
    const finishWelcome = (result: StarterResult) => {
        const user = currentUser
            ? {
                  ...currentUser,
                  onboarded_at: result.onboarded_at,
                  onboarding_starter: result.onboarding_starter,
              }
            : null;
        if (user) setUserInStorage(user);
        setCurrentUser(user);
        navigate('/today', { replace: true });
    };

    // The Inbox keeps offering a claimed share while the user stays on it (the
    // page remounts whenever Layout shows its first-load spinner), so the claim
    // is released on the first navigation away from it instead.
    useEffect(() => {
        if (location.pathname !== '/inbox') {
            clearSharedText();
        }
    }, [location.pathname]);

    useEffect(() => {
        if (i18n.isInitialized) {
            fetch(getLocalesPath(`${i18n.language}/translation.json`))
                .then((response) => {
                    return response.json();
                })
                .then((data) => {
                    i18n.addResourceBundle(
                        i18n.language,
                        'translation',
                        data,
                        true,
                        true
                    );
                })
                .catch((error) => {
                    console.error(
                        'Error manually fetching translation file:',
                        error
                    );
                });
        }
    }, [i18n.isInitialized]);

    const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
        const storedPreference = localStorage.getItem('isDarkMode');
        return storedPreference !== null
            ? storedPreference === 'true'
            : window.matchMedia('(prefers-color-scheme: dark)').matches;
    });

    const toggleDarkMode = () => {
        const newValue = !isDarkMode;
        setIsDarkMode(newValue);
        localStorage.setItem('isDarkMode', JSON.stringify(newValue));
    };

    const setAppearance = (theme: 'light' | 'dark' | 'system') => {
        if (theme === 'system') {
            localStorage.removeItem('isDarkMode');
            setIsDarkMode(
                window.matchMedia('(prefers-color-scheme: dark)').matches
            );
        } else {
            const isDark = theme === 'dark';
            setIsDarkMode(isDark);
            localStorage.setItem('isDarkMode', JSON.stringify(isDark));
        }
    };

    useEffect(() => {
        const updateTheme = () => {
            document.documentElement.classList.toggle('dark', isDarkMode);
        };
        updateTheme();

        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const mediaListener = (e: MediaQueryListEvent) => {
            if (!localStorage.getItem('isDarkMode')) {
                setIsDarkMode(e.matches);
            }
        };
        mediaQuery.addEventListener('change', mediaListener);
        return () => mediaQuery.removeEventListener('change', mediaListener);
    }, [isDarkMode]);

    const LoadingComponent = () => (
        <div className="flex items-center justify-center h-screen bg-gray-100 dark:bg-gray-900">
            <div className="text-xl font-semibold text-gray-700 dark:text-gray-200">
                {i18n.t(
                    'common.loading',
                    'Loading application... Please wait.'
                )}
            </div>
        </div>
    );

    // Only after every hook above: returning earlier would change the hook
    // count between renders and React would tear the whole tree down.
    if (!i18n.isInitialized) {
        return <LoadingScreen fullScreen />;
    }

    if (loading) {
        return <LoadingComponent />;
    }

    return (
        <Suspense fallback={<LoadingComponent />}>
            <Routes>
                {/* Reachable signed in or out: a browser that already has a
                    session can still open a member's link. */}
                <Route path="/sign-in-link" element={<SignInLink />} />
                {/* An MCP app asking for access: signed-out visitors are sent
                    to /login and brought back. Outside the app layout. */}
                <Route
                    path="/oauth/consent"
                    element={
                        <OAuthConsent
                            isSignedIn={!!currentUser}
                            isDarkMode={isDarkMode}
                        />
                    }
                />
                {/* A shared note: readable by anyone with the link, signed in
                    or not, and outside the app layout (no sidebar). */}
                <Route
                    path="/public/notes/:token"
                    element={
                        <PublicNotePage
                            isSignedIn={!!currentUser}
                            isDarkMode={isDarkMode}
                            toggleDarkMode={toggleDarkMode}
                        />
                    }
                />
                {/* The blog, for anyone, signed in or not. On a blog host it
                    renders at the root instead (see index.tsx). */}
                <Route
                    path="/blog/*"
                    element={
                        <BlogApp
                            basePath="/blog"
                            isDarkMode={isDarkMode}
                            toggleDarkMode={toggleDarkMode}
                        />
                    }
                />
                {currentUser ? (
                    <>
                        <Route
                            path="/subscription/new"
                            element={<SubscriptionRequired />}
                        />
                        <Route path="/demo" element={<DemoEntry />} />
                        {/* The marketing site links here whether or not the
                            visitor is signed in, so these send an existing
                            session home instead of falling through to 404. */}
                        {['/login', '/register', '/forgot-password'].map(
                            (path) => (
                                <Route
                                    key={path}
                                    path={path}
                                    element={<Navigate to="/" replace />}
                                />
                            )
                        )}
                        <Route
                            path="/reset-password"
                            element={<ResetPassword />}
                        />
                        <Route
                            element={
                                <SubscriptionGate>
                                    <Layout
                                        currentUser={currentUser}
                                        setCurrentUser={setCurrentUser}
                                        isDarkMode={isDarkMode}
                                        toggleDarkMode={toggleDarkMode}
                                    >
                                        {currentUser.onboarding_starter ===
                                            null &&
                                        location.pathname !== '/welcome' ? (
                                            <Navigate to="/welcome" replace />
                                        ) : (
                                            <Outlet />
                                        )}
                                    </Layout>
                                </SubscriptionGate>
                            }
                        >
                            <Route
                                index
                                element={<Navigate to="/today" replace />}
                            />
                            <Route path="/today" element={<TodayPage />} />
                            <Route
                                path="/welcome"
                                element={
                                    currentUser.onboarding_starter === null ? (
                                        <Suspense fallback={<LoadingScreen />}>
                                            <Welcome onDone={finishWelcome} />
                                        </Suspense>
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/today_legacy"
                                element={<Navigate to="/today" replace />}
                            />
                            <Route
                                path="/today/plan"
                                element={
                                    <Suspense
                                        fallback={
                                            <div className="p-4">
                                                {i18n.t(
                                                    'common.loading',
                                                    'Loading...'
                                                )}
                                            </div>
                                        }
                                    >
                                        <PlanMyDay />
                                    </Suspense>
                                }
                            />
                            <Route
                                path="/task/:uid"
                                element={<TaskLinkRedirect />}
                            />
                            <Route
                                path="/task/:uid/details"
                                element={<TaskDetails />}
                            />
                            <Route
                                path="/upcoming"
                                element={
                                    <Suspense
                                        fallback={
                                            <div className="p-4">
                                                {i18n.t(
                                                    'common.loading',
                                                    'Loading...'
                                                )}
                                            </div>
                                        }
                                    >
                                        <Tasks />
                                    </Suspense>
                                }
                            />
                            <Route
                                path="/tasks"
                                element={
                                    <Suspense
                                        fallback={
                                            <div className="p-4">
                                                {i18n.t(
                                                    'common.loading',
                                                    'Loading...'
                                                )}
                                            </div>
                                        }
                                    >
                                        <Tasks />
                                    </Suspense>
                                }
                            />
                            <Route
                                path="/eisenhower"
                                element={
                                    <Navigate to="/boards/eisenhower" replace />
                                }
                            />
                            <Route
                                path="/kanban"
                                element={
                                    <Navigate to="/boards/kanban" replace />
                                }
                            />
                            <Route
                                path="/boards/eisenhower"
                                element={<EisenhowerMatrix />}
                            />
                            <Route
                                path="/boards/kanban"
                                element={<KanbanBoard />}
                            />
                            <Route
                                path="/insights/daily-brief"
                                element={<DailyBriefPage />}
                            />
                            <Route
                                path="/insights/productivity"
                                element={<ProductivityPage />}
                            />
                            <Route
                                path="/insights/reports"
                                element={<ReportsPage />}
                            />
                            <Route path="/inbox" element={<InboxItems />} />
                            <Route path="/habits" element={<Habits />} />
                            <Route
                                path="/habit/new"
                                element={<Navigate to="/habits" replace />}
                            />
                            <Route
                                path="/habit/:uid"
                                element={<HabitDetails />}
                            />
                            <Route path="/templates" element={<Templates />} />
                            <Route path="/projects" element={<Projects />} />
                            <Route
                                path="/projects/completed"
                                element={<ProjectHistory />}
                            />
                            <Route
                                path="/project/:uidSlug"
                                element={<ProjectDetails />}
                            />
                            <Route path="/areas" element={<Areas />} />
                            <Route
                                path="/area/:uidSlug"
                                element={<AreaDetails />}
                            />
                            <Route path="/tags" element={<Tags />} />
                            <Route
                                path="/tag/:uidSlug"
                                element={<TagDetails />}
                            />
                            <Route path="/goals" element={<Goals />} />
                            <Route
                                path="/goal/new"
                                element={<Navigate to="/goals" replace />}
                            />
                            <Route
                                path="/goal/:uidSlug"
                                element={<GoalDetails />}
                            />
                            <Route path="/views" element={<Views />} />
                            <Route
                                path="/views/:uid"
                                element={<ViewDetail />}
                            />
                            <Route path="/notes" element={<Notes />} />
                            <Route path="/notes/:uid" element={<Notes />} />
                            <Route
                                path="/note/:uidSlug"
                                element={<NoteRedirect />}
                            />
                            <Route path="/calendar" element={<Calendar />} />
                            <Route
                                path="/profile"
                                element={
                                    new URLSearchParams(location.search).get(
                                        'section'
                                    ) === 'appearance' ? (
                                        <Navigate to="/appearance" replace />
                                    ) : (
                                        <ProfileSettings
                                            currentUser={currentUser}
                                        />
                                    )
                                }
                            />
                            <Route
                                path="/appearance"
                                element={
                                    <AppearancePage
                                        isDarkMode={isDarkMode}
                                        setAppearance={setAppearance}
                                    />
                                }
                            />
                            <Route
                                path="/about"
                                element={<About isDarkMode={isDarkMode} />}
                            />
                            <Route
                                path="/backup"
                                element={
                                    <BackupRestore
                                        isAdmin={currentUser.is_admin === true}
                                        onImportSuccess={() => {
                                            // A restore brings back the profile
                                            // settings, so reload them (#1776)
                                            invalidateProfileCache();
                                            fetchCurrentUser();
                                            // The sidebar and Tags page load
                                            // these once, so they would keep
                                            // showing the pre-import lists
                                            // (#2058)
                                            const state = useStore.getState();
                                            state.tagsStore.loadTags(true);
                                            state.areasStore.loadAreas(true);
                                            state.goalsStore.loadGoals(true);
                                            state.peopleStore.loadPeople(true);
                                            state.projectsStore.loadProjects();
                                            state.notesStore.loadNotes();
                                        }}
                                    />
                                }
                            />
                            <Route path="/people" element={<PeopleList />} />
                            <Route
                                path="/person/:uid"
                                element={<PersonDetails />}
                            />
                            <Route
                                path="/everyone"
                                element={<EveryoneDashboard />}
                            />
                            <Route path="/roadmap" element={<Roadmap />} />
                            <Route
                                path="/groups/:uid"
                                element={<GroupPage />}
                            />
                            <Route
                                path="/admin/billing"
                                element={
                                    currentUser?.is_admin === true ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                {React.createElement(
                                                    React.lazy(
                                                        () =>
                                                            import('./components/Admin/AdminBillingPage')
                                                    )
                                                )}
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin"
                                element={
                                    currentUser?.is_admin === true ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                {React.createElement(
                                                    React.lazy(
                                                        () =>
                                                            import('./components/Admin/AdminDashboardPage')
                                                    )
                                                )}
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin/ai-usage"
                                element={
                                    currentUser?.is_admin === true ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                {React.createElement(
                                                    React.lazy(
                                                        () =>
                                                            import('./components/Admin/AdminAiUsagePage')
                                                    )
                                                )}
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin/feedback"
                                element={
                                    currentUser?.is_admin === true ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                {React.createElement(
                                                    React.lazy(
                                                        () =>
                                                            import('./components/Admin/AdminFeedbackPage')
                                                    )
                                                )}
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin/waitlist"
                                element={
                                    currentUser?.is_admin === true ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                {React.createElement(
                                                    React.lazy(
                                                        () =>
                                                            import('./components/Admin/AdminWaitlistPage')
                                                    )
                                                )}
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin/users"
                                element={
                                    canOpenAccess(currentUser) ? (
                                        adminElement(
                                            <React.Suspense
                                                fallback={
                                                    <div className="p-4">
                                                        Loading...
                                                    </div>
                                                }
                                            >
                                                <AdminUsersPage />
                                            </React.Suspense>
                                        )
                                    ) : (
                                        <Navigate to="/today" replace />
                                    )
                                }
                            />
                            <Route
                                path="/admin/groups"
                                element={
                                    <Navigate
                                        to="/admin/users?tab=groups"
                                        replace
                                    />
                                }
                            />
                            <Route path="*" element={<NotFound />} />
                        </Route>
                    </>
                ) : (
                    <>
                        <Route path="/login" element={<Login />} />
                        <Route path="/demo" element={<DemoEntry />} />
                        <Route path="/register" element={<Register />} />
                        <Route
                            path="/forgot-password"
                            element={<ForgotPassword />}
                        />
                        <Route
                            path="/reset-password"
                            element={<ResetPassword />}
                        />
                        <Route
                            path="/auth/callback/:provider"
                            element={<OIDCCallback />}
                        />
                        <Route
                            path="/"
                            element={<Navigate to="/login" replace />}
                        />
                        <Route
                            path="*"
                            element={<Navigate to="/login" replace />}
                        />
                    </>
                )}
            </Routes>
        </Suspense>
    );
};

export default App;
