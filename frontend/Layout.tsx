import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import UpgradeModal from './components/Billing/UpgradeModal';
import TrialBanner from './components/Billing/TrialBanner';
import { SidebarProvider } from './contexts/SidebarContext';
import Navbar from './components/Navbar';
import Breadcrumbs from './components/Shared/Breadcrumbs';
import CaptureHost from './components/Capture/CaptureHost';
import TaskPanelHost from './components/Task/TaskPanelHost';
import { openCapture } from './utils/captureUi';
import Sidebar, { SIDEBAR_CANVAS } from './components/Sidebar';
import './styles/tailwind.css';
import ProjectModal from './components/Project/ProjectModal';
import AreaModal from './components/Area/AreaModal';
import GoalModal from './components/Goal/GoalModal';
import HabitModal from './components/Habits/HabitModal';
import TagModal from './components/Tag/TagModal';
import PersonModal from './components/People/PersonModal';
import { Area } from './entities/Area';
import { Tag } from './entities/Tag';
import { Person } from './entities/Person';
import { Project } from './entities/Project';
import { User } from './entities/User';
import { useStore } from './store/useStore';
import { applyFocus, isFocusDangling, useFocus } from './utils/focus';
import { createArea, updateArea } from './utils/areasService';
import { createTag, updateTag } from './utils/tagsService';
import { createPerson, updatePerson } from './utils/peopleService';
import {
    fetchProjects,
    createProject,
    updateProject,
} from './utils/projectsService';
import { isAuthError } from './utils/authUtils';
import { useLocation, useNavigate } from 'react-router-dom';
import { TaskRowExpansionProvider } from './components/Task/TaskRow/TaskRowExpansionContext';
import { getApiPath } from './config/paths';
import { KeyboardShortcutsConfig } from './utils/keyboardShortcutsService';
import PhotoCredit from './components/Shared/PhotoCredit';
import {
    CONTENT_BACKGROUND_OVERLAY,
    DARK_PHOTO_OVERLAY,
    contentBackgroundUrl,
    findContentBackground,
} from './constants/contentBackgrounds';

interface LayoutProps {
    currentUser: User;
    isDarkMode: boolean;
    setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
    toggleDarkMode: () => void;
    children: React.ReactNode;
}

const Layout: React.FC<LayoutProps> = ({
    currentUser,
    setCurrentUser,
    isDarkMode,
    toggleDarkMode,
    children,
}) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const isUpcomingView = location.pathname === '/upcoming';
    // Notes fill the content area edge to edge.
    const isNotesView = /^\/notes?(\/|$)/.test(location.pathname);
    // Pages remount on a path change so an expanded task row never carries
    // over. Notes stays mounted from one note to the next, so a pending
    // autosave and the editor focus survive the switch (#2072).
    const pageKey = isNotesView ? '/notes' : location.pathname;
    const [isSidebarOpen, setIsSidebarOpen] = useState(
        window.innerWidth >= 1024
    );
    const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
    const [isAreaModalOpen, setIsAreaModalOpen] = useState(false);
    const [isGoalModalOpen, setIsGoalModalOpen] = useState(false);
    const [isHabitModalOpen, setIsHabitModalOpen] = useState(false);
    const [isTagModalOpen, setIsTagModalOpen] = useState(false);
    const [isPersonModalOpen, setIsPersonModalOpen] = useState(false);

    const [selectedArea, setSelectedArea] = useState<Area | null>(null);
    const [selectedTag, setSelectedTag] = useState<Tag | null>(null);
    const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
    const [keyboardShortcuts, setKeyboardShortcuts] =
        useState<KeyboardShortcutsConfig | null>(null);

    // Fetch keyboard shortcuts from profile
    useEffect(() => {
        const fetchKeyboardShortcuts = async () => {
            try {
                const response = await fetch(getApiPath('profile'));
                if (response.ok) {
                    const data = await response.json();
                    if (data.keyboard_shortcuts) {
                        setKeyboardShortcuts(data.keyboard_shortcuts);
                    }
                }
            } catch (error) {
                console.error('Error fetching keyboard shortcuts:', error);
            }
        };
        fetchKeyboardShortcuts();
    }, []);

    const {
        notesStore: {
            notes,
            isLoading: isNotesLoading,
            isError: isNotesError,
            hasLoaded: hasNotesLoaded,
        },
        areasStore: {
            areas,
            isLoading: isAreasLoading,
            isError: isAreasError,
            hasLoaded: hasAreasLoaded,
        },
        tasksStore: {
            isLoading: isTasksLoading,
            isError: isTasksError,
            hasLoaded: hasTasksLoaded,
        },
        projectsStore: {
            projects,
            setProjects,
            isLoading: isProjectsLoading,
            isError: isProjectsError,
            hasLoaded: hasProjectsLoaded,
        },
        tagsStore: {
            tags,
            isLoading: isTagsLoading,
            isError: isTagsError,
            hasLoaded: hasTagsLoaded,
        },
    } = useStore();
    const contentBackground = findContentBackground(
        useStore((state) => state.userSettingsStore.contentBackground)
    );

    // A Focus pointing at a deleted area or project, or at a project that
    // left its area, is cleared once the lists it needs are loaded.
    const focus = useFocus();
    const haveAreas = useStore((state) => state.areasStore.hasLoaded);
    useEffect(() => {
        if (!focus || !haveAreas) return;
        if (focus.project_uid && projects.length === 0) return;
        if (isFocusDangling(focus, areas, projects)) {
            applyFocus(null).catch(() => undefined);
        }
    }, [focus, haveAreas, areas, projects]);
    const focusAreaId =
        areas.find((area) => area.uid === focus?.area_uid)?.id ?? null;

    // Task shortcuts and the sidebar's New > Task open the shared capture
    // box on Task. The navbar and phone buttons open it on Inbox.
    const openTaskModal = () => {
        openCapture('task');
    };

    useEffect(() => {
        const handleResize = () => {
            setIsSidebarOpen(window.innerWidth >= 1024);
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    useEffect(() => {
        // Load projects into global store if not already loaded
        const loadProjects = async () => {
            if (projects.length === 0 && !isProjectsLoading) {
                try {
                    const projectsData = await fetchProjects();
                    setProjects(projectsData);
                } catch (error) {
                    console.error('Failed to load projects in Layout:', error);
                }
            }
        };

        loadProjects();
    }, [projects.length, isProjectsLoading, setProjects]);

    useEffect(() => {
        // Load areas into global store if not already loaded
        const { hasLoaded, isLoading, loadAreas } =
            useStore.getState().areasStore;
        if (!hasLoaded && !isLoading) {
            loadAreas();
        }
    }, []);

    const openNewNote = () => {
        // Create notes in the Notes page editor instead of a modal: navigate
        // with a flag that Notes.tsx consumes to open a blank inline editor.
        navigate('/notes', { state: { newNote: Date.now() } });
        if (window.innerWidth < 1024) {
            setIsSidebarOpen(false);
        }
    };

    const openProjectModal = () => {
        setIsProjectModalOpen(true);
    };

    const closeProjectModal = () => {
        setIsProjectModalOpen(false);
    };

    const openNewHabit = () => {
        setIsHabitModalOpen(true);
    };

    const closeHabitModal = () => {
        setIsHabitModalOpen(false);
    };

    const openAreaModal = (area: Area | null = null) => {
        setSelectedArea(area);
        setIsAreaModalOpen(true);
    };

    const closeAreaModal = () => {
        setIsAreaModalOpen(false);
        setSelectedArea(null);
    };

    const openGoalModal = () => {
        setIsGoalModalOpen(true);
    };

    const closeGoalModal = () => {
        setIsGoalModalOpen(false);
    };

    const openTagModal = (tag: Tag | null = null) => {
        setSelectedTag(tag);
        setIsTagModalOpen(true);
    };

    const closeTagModal = () => {
        setIsTagModalOpen(false);
        setSelectedTag(null);
    };

    const openPersonModal = (person: Person | null = null) => {
        setSelectedPerson(person);
        setIsPersonModalOpen(true);
    };

    const closePersonModal = () => {
        setIsPersonModalOpen(false);
        setSelectedPerson(null);
    };

    const handleSaveProject = async (projectData: Project) => {
        try {
            if (projectData.uid) {
                await updateProject(projectData.uid, projectData);
            } else {
                await createProject(projectData);
            }
            const projectsData = await fetchProjects();
            setProjects(projectsData);
            closeProjectModal();
        } catch (error: any) {
            console.error('Error saving project:', error);
            // Don't close modal if there's an auth error (user will be redirected)
            if (isAuthError(error)) {
                return;
            }
            closeProjectModal();
        }
    };

    const handleSaveArea = async (areaData: Partial<Area>) => {
        try {
            let result: Area;
            if (areaData.uid) {
                result = await updateArea(areaData.uid, areaData);
                // Update existing area in global store
                const currentAreas = useStore.getState().areasStore.areas;
                useStore
                    .getState()
                    .areasStore.setAreas(
                        currentAreas.map((area) =>
                            area.uid === result.uid ? result : area
                        )
                    );
            } else {
                result = await createArea(areaData);
                // Add new area to global store
                const currentAreas = useStore.getState().areasStore.areas;
                useStore
                    .getState()
                    .areasStore.setAreas([...currentAreas, result]);
            }
            closeAreaModal();
        } catch (error: any) {
            console.error('Error saving area:', error);
            // Don't close modal if there's an auth error (user will be redirected)
            if (isAuthError(error)) {
                return;
            }
            closeAreaModal();
        }
    };

    const handleSaveTag = async (tagData: Tag) => {
        try {
            let result: Tag;
            if (tagData.uid) {
                result = await updateTag(tagData.uid, tagData);
                // Update existing tag in global store
                const currentTags = useStore.getState().tagsStore.tags;
                useStore
                    .getState()
                    .tagsStore.setTags(
                        currentTags.map((tag) =>
                            tag.uid === result.uid ? result : tag
                        )
                    );
            } else {
                result = await createTag(tagData);
                // Add new tag to global store
                const currentTags = useStore.getState().tagsStore.tags;
                useStore.getState().tagsStore.setTags([...currentTags, result]);
            }
            closeTagModal();
        } catch (error: any) {
            console.error('Error saving tag:', error);
            // Don't close modal if there's an auth error (user will be redirected)
            if (isAuthError(error)) {
                return;
            }
            // Re-throw error so TagModal can handle it
            throw error;
        }
    };

    const handleSavePerson = async (personData: Partial<Person>) => {
        try {
            const currentPeople = useStore.getState().peopleStore.people;
            if (selectedPerson?.uid) {
                const { person: result } = await updatePerson(
                    selectedPerson.uid,
                    personData
                );
                // Update existing person in global store
                useStore
                    .getState()
                    .peopleStore.setPeople(
                        currentPeople.map((person) =>
                            person.uid === result.uid ? result : person
                        )
                    );
            } else {
                const { person: result } = await createPerson(
                    personData as Omit<
                        Person,
                        'id' | 'uid' | 'user_id' | 'created_at' | 'updated_at'
                    >
                );
                // Add new person to global store
                useStore
                    .getState()
                    .peopleStore.setPeople([...currentPeople, result]);
            }
            closePersonModal();
        } catch (error: any) {
            console.error('Error saving person:', error);
            // Don't close modal if there's an auth error (user will be redirected)
            if (isAuthError(error)) {
                return;
            }
            closePersonModal();
        }
    };

    const mainContentMarginLeft = isSidebarOpen
        ? 'ml-sidebar'
        : 'ml-0 sm:ml-rail';

    // Only show the full-screen loader for a store's *first* load. Once a
    // store has loaded once, subsequent background refreshes (e.g. a page
    // forcing a fresh fetch on remount) must not swap out `{children}` -
    // doing so unmounts the routed page mid-fetch, which re-triggers its
    // mount effect and refetches again, looping forever (issue #1427).
    // The same holds for a store's first load once the page is on screen:
    // a page opened from a link mounts, then Layout or the page starts
    // loading areas, and swapping the page out here made it fetch its data
    // a second time (#2022). So the loader only ever covers a page that has
    // not been shown yet.
    const pageShown = useRef(false);
    const isLoading =
        !pageShown.current &&
        ((isNotesLoading && !hasNotesLoaded) ||
            (isAreasLoading && !hasAreasLoaded) ||
            (isTasksLoading && !hasTasksLoaded) ||
            (isProjectsLoading && !hasProjectsLoaded) ||
            (isTagsLoading && !hasTagsLoaded));
    useEffect(() => {
        if (!isLoading) pageShown.current = true;
    });
    const isError =
        isNotesError ||
        isAreasError ||
        isTasksError ||
        isProjectsError ||
        isTagsError;

    // A failed load keeps the page and offers a retry here, instead of
    // replacing the whole app until a reload (#1936).
    const retryFailedLoads = () => {
        const state = useStore.getState();
        if (state.notesStore.isError) state.notesStore.loadNotes();
        if (state.areasStore.isError) state.areasStore.loadAreas(true);
        if (state.projectsStore.isError) state.projectsStore.loadProjects();
        if (state.tagsStore.isError) state.tagsStore.loadTags(true);
        if (state.tasksStore.isError) state.tasksStore.setError(false);
    };

    // The app canvas: the sidebar on it, and the page as a rounded panel
    // beside it with its own top bar. The panel sits 8px in, so the bar ends
    // 64px down, where fixed overlays (modals, toasts, search) expect it.
    // The page background photo sits behind both the top bar and the page,
    // so the bar reads as part of the panel.
    const onDarkPhoto = !isDarkMode && !!contentBackground?.dark;
    // Recolors text that sits straight on the photo, see tailwind.palettes.js.
    const photoTextClass =
        isDarkMode || !contentBackground
            ? ''
            : onDarkPhoto
              ? 'on-dark-photo'
              : 'on-light-photo';
    const background = contentBackground ? (
        <>
            <div
                aria-hidden="true"
                className="absolute inset-0 bg-cover bg-center"
                style={{
                    backgroundImage: `url(${contentBackgroundUrl(contentBackground)})`,
                }}
                data-testid="content-background"
            />
            <div
                aria-hidden="true"
                className={`absolute inset-0 ${contentBackground.dark ? DARK_PHOTO_OVERLAY : CONTENT_BACKGROUND_OVERLAY}`}
            />
            <PhotoCredit
                background={contentBackground}
                className="absolute bottom-3 left-3"
            />
        </>
    ) : null;

    const renderShell = (
        panel: React.ReactNode,
        overlays?: React.ReactNode
    ) => (
        <div className={`min-h-screen ${isDarkMode ? 'dark' : ''}`}>
            <div className={`h-screen ${SIDEBAR_CANVAS}`}>
                <Sidebar
                    isSidebarOpen={isSidebarOpen}
                    setIsSidebarOpen={setIsSidebarOpen}
                    currentUser={currentUser}
                    isDarkMode={isDarkMode}
                    toggleDarkMode={toggleDarkMode}
                    openTaskModal={openTaskModal}
                    openProjectModal={openProjectModal}
                    onCreateNote={openNewNote}
                    openAreaModal={openAreaModal}
                    openGoalModal={openGoalModal}
                    openTagModal={openTagModal}
                    openPersonModal={openPersonModal}
                    openNewHabit={openNewHabit}
                    notes={notes}
                    areas={areas}
                    tags={tags}
                    keyboardShortcuts={keyboardShortcuts}
                />
                <div
                    className={`transition-all duration-300 ease-in-out ${mainContentMarginLeft} h-screen flex flex-col sm:p-2 sm:pl-0`}
                >
                    <div
                        className={`relative flex flex-col flex-1 min-h-0 overflow-hidden bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100 pt-[env(safe-area-inset-top)] sm:rounded-2xl sm:shadow-sm sm:pt-0 ${photoTextClass}`}
                    >
                        {background}
                        <Navbar
                            transparent={!!background}
                            onDarkPhoto={onDarkPhoto}
                            isDarkMode={isDarkMode}
                            toggleDarkMode={toggleDarkMode}
                            currentUser={currentUser}
                            setCurrentUser={setCurrentUser}
                            isSidebarOpen={isSidebarOpen}
                            setIsSidebarOpen={setIsSidebarOpen}
                        />
                        {panel}
                    </div>
                </div>
            </div>
            {overlays}
        </div>
    );

    if (isLoading) {
        return renderShell(
            <div className="flex-1 flex items-center justify-center">
                <div className="text-xl text-gray-700 dark:text-gray-200">
                    {t('common.loading')}
                </div>
            </div>
        );
    }

    return (
        <SidebarProvider isSidebarOpen={isSidebarOpen}>
            <UpgradeModal />
            {renderShell(
                <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
                    <div
                        className={`relative flex-1 flex flex-col py-0 px-0 transition-all duration-300 ${
                            isNotesView ? 'pt-0' : 'pt-4'
                        } ${
                            isUpcomingView
                                ? 'md:px-6 lg:px-8'
                                : isNotesView
                                  ? ''
                                  : 'md:px-4'
                        } overflow-hidden`}
                    >
                        <div
                            className={`w-full h-full ${
                                isNotesView
                                    ? 'flex flex-col overflow-hidden'
                                    : 'overflow-auto'
                            }`}
                        >
                            {isError && (
                                <div
                                    role="alert"
                                    className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300"
                                >
                                    <span>
                                        {t('errors.somethingWentWrong')}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={retryFailedLoads}
                                        className="flex-shrink-0 rounded-md px-2.5 py-1 font-medium hover:bg-red-100 dark:hover:bg-red-900/40"
                                    >
                                        {t('common.retry')}
                                    </button>
                                </div>
                            )}
                            <TrialBanner />
                            <Breadcrumbs />
                            <TaskRowExpansionProvider key={pageKey}>
                                {children}
                            </TaskRowExpansionProvider>
                        </div>
                    </div>
                </div>,
                <>
                    {isProjectModalOpen && (
                        <ProjectModal
                            isOpen={isProjectModalOpen}
                            onClose={closeProjectModal}
                            onSave={handleSaveProject}
                            onDelete={async (projectUid) => {
                                try {
                                    const { deleteProject } =
                                        await import('./utils/projectsService');
                                    await deleteProject(projectUid);

                                    // Update global projects store
                                    const currentProjects =
                                        useStore.getState().projectsStore
                                            .projects;
                                    useStore
                                        .getState()
                                        .projectsStore.setProjects(
                                            currentProjects.filter(
                                                (p) => p.uid !== projectUid
                                            )
                                        );

                                    closeProjectModal();
                                } catch (error) {
                                    console.error(
                                        'Error deleting project:',
                                        error
                                    );
                                }
                            }}
                            areas={areas}
                            defaultAreaId={focusAreaId}
                        />
                    )}

                    {isAreaModalOpen && (
                        <AreaModal
                            isOpen={isAreaModalOpen}
                            onClose={closeAreaModal}
                            onSave={handleSaveArea}
                            area={selectedArea}
                        />
                    )}

                    {isGoalModalOpen && (
                        <GoalModal
                            isOpen={isGoalModalOpen}
                            onClose={closeGoalModal}
                        />
                    )}

                    {isHabitModalOpen && (
                        <HabitModal
                            isOpen={isHabitModalOpen}
                            onClose={closeHabitModal}
                        />
                    )}

                    {isTagModalOpen && (
                        <TagModal
                            isOpen={isTagModalOpen}
                            onClose={closeTagModal}
                            onSave={handleSaveTag}
                            tag={selectedTag}
                        />
                    )}

                    {isPersonModalOpen && (
                        <PersonModal
                            person={selectedPerson}
                            onSave={handleSavePerson}
                            onClose={closePersonModal}
                        />
                    )}

                    <CaptureHost sidebarOpen={isSidebarOpen} />
                    <TaskPanelHost />
                </>
            )}
        </SidebarProvider>
    );
};

export default Layout;
