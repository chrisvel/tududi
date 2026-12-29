import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserIcon, BoltIcon, InboxIcon } from '@heroicons/react/24/solid';
import {
    EnvelopeIcon,
    MagnifyingGlassIcon,
    Cog6ToothIcon,
    ShieldCheckIcon,
    SwatchIcon,
    CircleStackIcon,
    InformationCircleIcon,
    ArrowRightStartOnRectangleIcon,
} from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import PomodoroTimer from './Shared/PomodoroTimer';
import UniversalSearch from './UniversalSearch/UniversalSearch';
import SidebarPanelIcon from './Sidebar/SidebarPanelIcon';
import NotificationsDropdown from './Notifications/NotificationsDropdown';
import FocusChip from './Focus/FocusChip';
import { getApiPath, getAssetPath } from '../config/paths';
import { getFeatureFlags, FeatureFlags } from '../utils/featureFlags';
import PlanBadge from './Billing/PlanBadge';
import { setUserTimezone } from '../utils/dateUtils';
import {
    fetchProfile as fetchProfileFromService,
    invalidateProfileCache,
} from '../utils/profileService';
import {
    clearBillingStatusCache,
    refreshBillingStatus,
} from '../utils/billingService';
import { notifySwClearCache } from '../utils/swUtils';
import { detachPushForLogout } from '../utils/pushService';
import { resetSessionState } from '../utils/sessionReset';
import { toggleCapture, useCaptureUi } from '../utils/captureUi';

interface NavbarProps {
    isDarkMode: boolean;
    toggleDarkMode: () => void;
    currentUser: {
        email: string;
        avatar_image?: string;
        is_admin?: boolean;
    };
    setCurrentUser: React.Dispatch<React.SetStateAction<any>>;
    isSidebarOpen: boolean;
    setIsSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
    // Tints the bar instead of hiding the page background photo behind it
    transparent?: boolean;
    onDarkPhoto?: boolean;
}

const Navbar: React.FC<NavbarProps> = ({
    currentUser,
    setCurrentUser,
    isSidebarOpen,
    setIsSidebarOpen,
    isDarkMode,
    transparent = false,
    onDarkPhoto = false,
}) => {
    const { t } = useTranslation();
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
    const [pomodoroEnabled, setPomodoroEnabled] = useState(false); // Off until turned on in Settings
    const [featureFlags, setFeatureFlags] = useState<FeatureFlags>({
        hosted: false,
        billing: false,
        telegram: false,
    });
    const dropdownRef = useRef<HTMLDivElement>(null);
    const navigate = useNavigate();
    const { open: captureOpen } = useCaptureUi();
    // Dispatch event when mobile search state changes
    useEffect(() => {
        window.dispatchEvent(
            new CustomEvent('mobileSearchToggle', {
                detail: { isOpen: isMobileSearchOpen },
            })
        );
    }, [isMobileSearchOpen]);

    // Pages open Universal Search with an openUniversalSearch event; on
    // phones that means showing the navbar search bar.
    useEffect(() => {
        const handleOpenSearch = () => {
            if (window.innerWidth < 768) setIsMobileSearchOpen(true);
        };
        window.addEventListener('openUniversalSearch', handleOpenSearch);
        return () =>
            window.removeEventListener('openUniversalSearch', handleOpenSearch);
    }, []);

    // Listen for close mobile search events
    useEffect(() => {
        const handleCloseMobileSearch = () => {
            setIsMobileSearchOpen(false);
        };

        window.addEventListener('closeMobileSearch', handleCloseMobileSearch);

        return () => {
            window.removeEventListener(
                'closeMobileSearch',
                handleCloseMobileSearch
            );
        };
    }, []);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                dropdownRef.current &&
                !dropdownRef.current.contains(event.target as Node)
            ) {
                setIsDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, []);

    // Fetch user's pomodoro setting and feature flags
    useEffect(() => {
        const loadProfile = async () => {
            try {
                const profile = await fetchProfileFromService();
                setPomodoroEnabled(
                    profile.features?.pomodoro_enabled !== undefined
                        ? profile.features.pomodoro_enabled
                        : false
                );
                if (profile.timezone) {
                    setUserTimezone(profile.timezone);
                }
            } catch (error) {
                console.error('Error fetching profile:', error);
            }
        };

        const fetchFlags = async () => {
            const flags = await getFeatureFlags();
            setFeatureFlags(flags);
            if (flags.hosted) {
                refreshBillingStatus().catch(() => {});
            }
        };

        loadProfile();
        fetchFlags();

        // Listen for Pomodoro setting changes from ProfileSettings
        const handlePomodoroSettingChange = (event: CustomEvent) => {
            setPomodoroEnabled(event.detail.enabled);
        };

        window.addEventListener(
            'pomodoroSettingChanged',
            handlePomodoroSettingChange as EventListener
        );

        return () => {
            window.removeEventListener(
                'pomodoroSettingChanged',
                handlePomodoroSettingChange as EventListener
            );
        };
    }, []);

    const toggleDropdown = () => {
        setIsDropdownOpen(!isDropdownOpen);
    };

    const handleLogout = async () => {
        invalidateProfileCache();
        clearBillingStatusCache();
        await detachPushForLogout();
        try {
            const response = await fetch(getApiPath('logout'), {
                method: 'GET',
                credentials: 'include',
            });

            if (response.ok) {
                notifySwClearCache();
                resetSessionState();
                setCurrentUser(null);
                navigate('/login');
            } else {
                console.error('Logout failed:', await response.json());
            }
        } catch (error) {
            console.error('Error during logout:', error);
        }
    };

    return (
        <nav
            className={`relative z-30 has-[[data-testid=universal-search][data-state=open]]:z-50 flex-shrink-0 text-gray-900 dark:text-white ${
                transparent
                    ? `${onDarkPhoto ? 'bg-gray-900/30' : 'bg-gray-100/40'} dark:bg-gray-800/40 backdrop-blur-md`
                    : 'bg-gray-100 dark:bg-gray-800'
            }`}
        >
            {/* Main bar row */}
            <div className="h-14 flex items-center justify-between">
                {/* On phones with the sidebar closed, the button that brings
                    it back and the logo (the sidebar's logo is off screen);
                    then the Focus chip that scopes the app */}
                <div className="flex items-center gap-1 pl-3 sm:pl-4 flex-shrink-0 min-w-0">
                    {!isSidebarOpen && (
                        <>
                            <button
                                onClick={() => setIsSidebarOpen(true)}
                                className="sm:hidden p-2 h-12 w-12 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-200 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                aria-label="Expand Sidebar"
                                data-testid="sidebar-expand"
                            >
                                <SidebarPanelIcon className="h-7 w-7" />
                            </button>
                            <Link
                                to="/"
                                className="sm:hidden flex items-center justify-center h-11 w-11"
                                aria-label="tududi"
                                data-testid="navbar-logo"
                            >
                                <img
                                    src={getAssetPath('icon-logo.png')}
                                    alt="tududi"
                                    className="h-7 w-7 rounded-md"
                                />
                            </Link>
                        </>
                    )}
                    <FocusChip />
                </div>
                {/* Search, toward the right next to the actions (hidden on mobile) */}
                <div className="hidden md:flex flex-1 justify-end px-2">
                    <UniversalSearch />
                </div>

                {/* Right section - Actions and user menu */}
                <div className="flex items-center justify-end space-x-2 sm:space-x-4 max-md:px-2 px-4 sm:px-6 lg:px-8 flex-shrink-0">
                    {/* Mobile search toggle button */}
                    <button
                        onClick={() =>
                            setIsMobileSearchOpen(!isMobileSearchOpen)
                        }
                        className="md:hidden flex items-center bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 rounded-full focus:outline-none transition-all duration-200 p-2 justify-center h-11 w-11"
                        aria-label={t('navigation.toggleSearch')}
                        title={t('navigation.search')}
                    >
                        <MagnifyingGlassIcon className="h-5 w-5" />
                    </button>

                    <button
                        type="button"
                        onClick={() => toggleCapture('inbox')}
                        aria-haspopup="dialog"
                        aria-expanded={captureOpen}
                        data-testid="capture-navbar-button"
                        className="flex items-center bg-blue-500 hover:bg-blue-600 text-white rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 transition-all duration-200 px-2 py-2 max-md:h-11 max-md:w-11 max-md:justify-center md:px-3 md:py-2"
                        aria-label={t('navigation.quickInboxCapture')}
                        title={t('navigation.quickInboxCapture')}
                    >
                        <BoltIcon className="h-4 w-4 text-white" />
                        <InboxIcon className="hidden md:inline-block ml-1.5 h-4 w-4 text-blue-200" />
                    </button>
                    {pomodoroEnabled && <PomodoroTimer />}

                    <NotificationsDropdown isDarkMode={isDarkMode} />

                    <div className="relative" ref={dropdownRef}>
                        <button
                            onClick={toggleDropdown}
                            className="flex items-center justify-center max-md:h-11 max-md:w-11 focus:outline-none"
                            aria-label={t('navigation.userMenu')}
                        >
                            {currentUser?.avatar_image ? (
                                <img
                                    src={getApiPath(currentUser.avatar_image)}
                                    alt="User Avatar"
                                    className="h-8 w-8 rounded-full object-cover border-2 border-green-500"
                                />
                            ) : (
                                <div className="h-8 w-8 rounded-full border-2 border-green-500 bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
                                    <UserIcon className="h-6 w-6 text-gray-500 dark:text-gray-300" />
                                </div>
                            )}
                        </button>
                        {isDropdownOpen && (
                            <div
                                ref={dropdownRef}
                                className="absolute right-0 top-full mt-2 min-w-48 w-max max-md:max-w-[calc(100vw-24px)] bg-white dark:bg-gray-800 rounded-md shadow-lg py-1 border border-gray-200 dark:border-gray-700"
                            >
                                {currentUser?.email && (
                                    <div className="px-4 py-2 max-md:min-h-12 max-md:text-[17px] max-md:break-words text-sm text-gray-600 dark:text-gray-400 border-b border-gray-200 dark:border-gray-600 flex items-center">
                                        <EnvelopeIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2" />
                                        {currentUser.email}
                                    </div>
                                )}
                                {featureFlags.hosted && <PlanBadge />}
                                {currentUser?.is_admin && (
                                    <Link
                                        to="/admin"
                                        className="flex items-center justify-between px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                        onClick={() => setIsDropdownOpen(false)}
                                        data-testid="navbar-admin-link"
                                    >
                                        <span className="flex items-center">
                                            <ShieldCheckIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                            {t('navigation.admin', 'Admin')}
                                        </span>
                                        <span className="ml-3 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide uppercase bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200">
                                            {featureFlags.hosted
                                                ? t(
                                                      'admin.roles.names.superadmin',
                                                      'Superadmin'
                                                  )
                                                : t(
                                                      'navigation.adminBadge',
                                                      'Admin'
                                                  )}
                                        </span>
                                    </Link>
                                )}
                                <Link
                                    to="/profile"
                                    className="flex items-center px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                    onClick={() => setIsDropdownOpen(false)}
                                >
                                    <Cog6ToothIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                    {t(
                                        'navigation.profileSettings',
                                        'Profile Settings'
                                    )}
                                </Link>
                                <Link
                                    to="/appearance"
                                    className="flex items-center px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                    onClick={() => setIsDropdownOpen(false)}
                                >
                                    <SwatchIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                    {t('profile.appearance', 'Appearance')}
                                </Link>
                                <Link
                                    to="/backup"
                                    className="flex items-center px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                    onClick={() => setIsDropdownOpen(false)}
                                >
                                    <CircleStackIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                    {t(
                                        'navigation.backupRestore',
                                        'Backup & Restore'
                                    )}
                                </Link>
                                {!featureFlags.hosted && (
                                    <Link
                                        to="/about"
                                        className="flex items-center px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                        onClick={() => setIsDropdownOpen(false)}
                                    >
                                        <InformationCircleIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                        {t('navigation.about', 'About')}
                                    </Link>
                                )}
                                <hr className="my-1 border-gray-200 dark:border-gray-600" />
                                <button
                                    onClick={() => {
                                        setIsDropdownOpen(false);
                                        handleLogout();
                                    }}
                                    className="w-full flex items-center px-4 py-2 max-md:min-h-12 max-md:text-[17px] text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                >
                                    <ArrowRightStartOnRectangleIcon className="h-4 w-4 max-md:h-5 max-md:w-5 mr-2 shrink-0" />
                                    {t('navigation.logout', 'Logout')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Mobile search bar - toggleable on mobile with fade animation */}
            <div
                className={`md:hidden border-t border-gray-200 dark:border-gray-700 px-4 overflow-hidden transition-all duration-300 ease-in-out ${
                    isMobileSearchOpen
                        ? 'max-h-20 py-2 opacity-100'
                        : 'max-h-0 py-0 opacity-0'
                }`}
            >
                <UniversalSearch />
            </div>
        </nav>
    );
};

export default Navbar;
