import React, { useState, useRef, useEffect } from 'react';
import {
    BellIcon,
    CheckIcon,
    XMarkIcon,
    InformationCircleIcon,
    ExclamationTriangleIcon,
    ExclamationCircleIcon,
    CheckCircleIcon,
} from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { getApiPath } from '../../config/paths';
import { fetchWithCsrf } from '../../utils/csrfService';
import {
    InvitationId,
    acceptInvitation,
    declineInvitation,
} from '../../utils/sharesService';
import { useStore } from '../../store/useStore';
import { openTaskPanel } from '../../store/taskPanelStore';
import { startVisiblePolling } from '../../utils/visiblePolling';

// Direct share invitations carry a numeric id; ones that came through a group
// carry a string such as "g12".
const isInvitationId = (value: unknown): value is InvitationId =>
    typeof value === 'number' || (typeof value === 'string' && value !== '');

interface Notification {
    id: number;
    uid: string;
    type?: string;
    title: string;
    message: string;
    level: 'info' | 'warning' | 'error' | 'success';
    source: string;
    read_at: string | null;
    created_at: string;
    data?: {
        taskUid?: string;
        taskUids?: string[];
        count?: number;
        projectUid?: string;
        invitationId?: InvitationId;
        resourceType?: string;
        resourceUid?: string;
        [key: string]: any;
    };
}

interface NotificationsDropdownProps {
    isDarkMode: boolean;
}

const NotificationsDropdown: React.FC<NotificationsDropdownProps> = ({
    isDarkMode,
}) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const loadProjects = useStore((state) => state.projectsStore.loadProjects);
    const [isOpen, setIsOpen] = useState(false);
    const [unreadCount, setUnreadCount] = useState(0);
    const [notifications, setNotifications] = useState<Notification[]>([]);
    const [loading, setLoading] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const fetchUnreadCount = async () => {
        try {
            const response = await fetch(
                getApiPath('notifications/unread-count'),
                {
                    credentials: 'include',
                }
            );
            if (response.ok) {
                const data = await response.json();
                setUnreadCount(data.count || 0);
            }
        } catch (error) {
            console.error('Error fetching unread count:', error);
        }
    };

    const fetchNotifications = async () => {
        setLoading(true);
        try {
            const response = await fetch(
                getApiPath('notifications?limit=20&includeRead=true'),
                {
                    credentials: 'include',
                }
            );
            if (response.ok) {
                const data = await response.json();
                setNotifications(data.notifications || []);
            }
        } catch (error) {
            console.error('Error fetching notifications:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchUnreadCount();
        return startVisiblePolling(fetchUnreadCount, 30000);
    }, []);

    useEffect(() => {
        if (isOpen) {
            fetchNotifications();
        }
    }, [isOpen]);

    const handleToggle = () => {
        setIsOpen(!isOpen);
    };

    const handleMarkAsRead = async (uid: string) => {
        try {
            const response = await fetchWithCsrf(
                getApiPath(`notifications/${uid}/read`),
                {
                    method: 'POST',
                    credentials: 'include',
                }
            );

            if (response.ok) {
                const data = await response.json();
                const updatedNotification: Notification | undefined =
                    data.notification;
                if (updatedNotification) {
                    setNotifications((prev) =>
                        prev.map((n) =>
                            n.uid === uid
                                ? {
                                      ...n,
                                      read_at: updatedNotification.read_at,
                                  }
                                : n
                        )
                    );
                }
                fetchUnreadCount();
            }
        } catch (error) {
            console.error('Error marking notification as read:', error);
        }
    };

    const handleMarkAllAsRead = async () => {
        try {
            const response = await fetchWithCsrf(
                getApiPath('notifications/mark-all-read'),
                {
                    method: 'POST',
                    credentials: 'include',
                }
            );

            if (response.ok) {
                const now = new Date().toISOString();
                setNotifications((prev) =>
                    prev.map((n) => ({ ...n, read_at: now }))
                );
                setUnreadCount(0);
            }
        } catch (error) {
            console.error('Error marking all notifications as read:', error);
        }
    };

    const handleDelete = async (uid: string) => {
        try {
            const response = await fetchWithCsrf(
                getApiPath(`notifications/${uid}`),
                {
                    method: 'DELETE',
                    credentials: 'include',
                }
            );
            if (response.ok) {
                setNotifications((prev) => prev.filter((n) => n.uid !== uid));
                fetchUnreadCount();
            }
        } catch (error) {
            console.error('Error deleting notification:', error);
        }
    };

    const [answeredInvitations, setAnsweredInvitations] = useState<
        Record<string, 'accepted' | 'declined'>
    >({});

    const isPendingInvitation = (notification: Notification) =>
        notification.type === 'share_invitation' &&
        isInvitationId(notification.data?.invitationId) &&
        !answeredInvitations[notification.uid];

    const handleInvitation = async (
        notification: Notification,
        answer: 'accept' | 'decline'
    ) => {
        const invitationId = notification.data?.invitationId;
        if (!isInvitationId(invitationId)) return;
        try {
            if (answer === 'accept') {
                await acceptInvitation(invitationId);
            } else {
                await declineInvitation(invitationId);
            }
            setAnsweredInvitations((prev) => ({
                ...prev,
                [notification.uid]:
                    answer === 'accept' ? 'accepted' : 'declined',
            }));
            // May have gained (or, on decline of the last one, not) a
            // collaborator; let the app re-read has_collaborators.
            window.dispatchEvent(new CustomEvent('collaboratorsChanged'));
            if (!notification.read_at) {
                handleMarkAsRead(notification.uid);
            }
            if (
                answer === 'accept' &&
                notification.data?.resourceType &&
                notification.data?.resourceUid
            ) {
                const { resourceType, resourceUid } = notification.data;
                await loadProjects();
                setIsOpen(false);
                if (resourceType === 'project') {
                    navigate(`/project/${resourceUid}`);
                } else if (resourceType === 'area' || resourceType === 'goal') {
                    // The area/goal container is not listed for collaborators;
                    // its shared projects show up on the Projects page.
                    navigate('/projects');
                }
            }
        } catch (error) {
            console.error('Error answering share invitation:', error);
        }
    };

    const getLevelIcon = (level: string) => {
        switch (level) {
            case 'success':
                return (
                    <CheckCircleIcon className="h-5 w-5 text-green-500 flex-shrink-0" />
                );
            case 'warning':
                return (
                    <ExclamationTriangleIcon className="h-5 w-5 text-yellow-500 flex-shrink-0" />
                );
            case 'error':
                return (
                    <ExclamationCircleIcon className="h-5 w-5 text-red-500 flex-shrink-0" />
                );
            default:
                return (
                    <InformationCircleIcon className="h-5 w-5 text-blue-500 flex-shrink-0" />
                );
        }
    };

    const formatTimestamp = (timestamp: string) => {
        const date = new Date(timestamp);
        const now = new Date();
        const diff = now.getTime() - date.getTime();
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return t('notifications.justNow', 'Just now');
        if (minutes < 60)
            return t('notifications.minutesAgo', '{{count}} min ago', {
                count: minutes,
            });
        if (hours < 24)
            return t('notifications.hoursAgo', '{{count}}h ago', {
                count: hours,
            });
        if (days < 7)
            return t('notifications.daysAgo', '{{count}}d ago', {
                count: days,
            });
        return date.toLocaleDateString();
    };

    const handleNotificationClick = (notification: Notification) => {
        if (
            notification.type === 'task_assigned' &&
            (notification.data?.count ?? 1) > 1
        ) {
            setIsOpen(false);
            navigate('/tasks?assigned_to=me&status=active');
        } else if (notification.data?.taskUid) {
            setIsOpen(false);
            openTaskPanel(notification.data.taskUid);
        } else if (notification.data?.projectUid) {
            setIsOpen(false);
            navigate(`/project/${notification.data.projectUid}`);
        }
    };

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                dropdownRef.current &&
                !dropdownRef.current.contains(event.target as Node)
            ) {
                setIsOpen(false);
            }
        };

        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen]);

    return (
        <div className="relative" ref={dropdownRef}>
            <button
                onClick={handleToggle}
                className="relative flex items-center justify-center max-md:h-11 max-md:w-11 focus:outline-none"
                aria-label={t('profile.notifications')}
            >
                <BellIcon className="h-6 w-6 text-gray-700 dark:text-gray-300" />
                {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] rounded-full h-4 min-w-4 px-1 flex items-center justify-center font-medium">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {isOpen && (
                <div
                    className={`absolute right-0 mt-2 w-96 max-md:fixed max-md:left-2 max-md:right-2 max-md:w-auto rounded-lg shadow-lg z-50 ${
                        isDarkMode ? 'bg-gray-800' : 'bg-white'
                    } border ${
                        isDarkMode ? 'border-gray-700' : 'border-gray-200'
                    }`}
                >
                    <div
                        className={`p-4 border-b flex items-center justify-between ${
                            isDarkMode ? 'border-gray-700' : 'border-gray-200'
                        }`}
                    >
                        <h3 className="text-lg font-semibold">
                            {t('notifications.title', 'Notifications')}
                        </h3>
                        {unreadCount > 0 && (
                            <button
                                onClick={handleMarkAllAsRead}
                                className="text-xs text-blue-500 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-300"
                            >
                                {t(
                                    'notifications.markAllRead',
                                    'Mark all as read'
                                )}
                            </button>
                        )}
                    </div>
                    <div className="max-h-96 overflow-y-auto">
                        {loading ? (
                            <div className="p-4 text-center">
                                <p className="text-sm text-gray-500 dark:text-gray-400">
                                    {t('notifications.loading', 'Loading...')}
                                </p>
                            </div>
                        ) : notifications.length === 0 ? (
                            <div className="p-4 text-center">
                                <p className="text-sm text-gray-500 dark:text-gray-400">
                                    {t(
                                        'notifications.noNotifications',
                                        'No notifications yet'
                                    )}
                                </p>
                            </div>
                        ) : (
                            notifications.map((notification) => (
                                <div
                                    key={notification.uid}
                                    className={`p-4 border-b ${
                                        isDarkMode
                                            ? 'border-gray-700'
                                            : 'border-gray-200'
                                    } ${
                                        !notification.read_at
                                            ? isDarkMode
                                                ? 'bg-gray-700/50'
                                                : 'bg-blue-50'
                                            : ''
                                    } hover:${
                                        isDarkMode
                                            ? 'bg-gray-700'
                                            : 'bg-gray-50'
                                    } transition-colors`}
                                >
                                    <div className="flex items-start space-x-3">
                                        {getLevelIcon(notification.level)}
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-start justify-between">
                                                <div
                                                    className={`flex-1 ${
                                                        notification.data
                                                            ?.taskUid ||
                                                        notification.data
                                                            ?.projectUid
                                                            ? 'cursor-pointer'
                                                            : ''
                                                    }`}
                                                    onClick={() =>
                                                        handleNotificationClick(
                                                            notification
                                                        )
                                                    }
                                                >
                                                    <p className="text-sm font-medium">
                                                        {notification.title}
                                                    </p>
                                                    <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                                                        {notification.message}
                                                    </p>
                                                    <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">
                                                        {formatTimestamp(
                                                            notification.created_at
                                                        )}
                                                    </p>
                                                    {isPendingInvitation(
                                                        notification
                                                    ) && (
                                                        <div className="flex items-center space-x-2 mt-2">
                                                            <button
                                                                onClick={(
                                                                    e
                                                                ) => {
                                                                    e.stopPropagation();
                                                                    handleInvitation(
                                                                        notification,
                                                                        'accept'
                                                                    );
                                                                }}
                                                                className="px-2 py-1 text-xs rounded bg-blue-600 text-white hover:bg-blue-700"
                                                            >
                                                                {t(
                                                                    'shares.acceptInvitation',
                                                                    'Accept'
                                                                )}
                                                            </button>
                                                            <button
                                                                onClick={(
                                                                    e
                                                                ) => {
                                                                    e.stopPropagation();
                                                                    handleInvitation(
                                                                        notification,
                                                                        'decline'
                                                                    );
                                                                }}
                                                                className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-600"
                                                            >
                                                                {t(
                                                                    'shares.declineInvitation',
                                                                    'Decline'
                                                                )}
                                                            </button>
                                                        </div>
                                                    )}
                                                    {answeredInvitations[
                                                        notification.uid
                                                    ] && (
                                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                                                            {answeredInvitations[
                                                                notification.uid
                                                            ] === 'accepted'
                                                                ? t(
                                                                      'shares.invitationAccepted',
                                                                      'Invitation accepted'
                                                                  )
                                                                : t(
                                                                      'shares.invitationDeclined',
                                                                      'Invitation declined'
                                                                  )}
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="flex items-center space-x-1 ml-2">
                                                    {!notification.read_at && (
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleMarkAsRead(
                                                                    notification.uid
                                                                );
                                                            }}
                                                            className="p-1 hover:bg-gray-200 dark:hover:bg-gray-600 rounded"
                                                            title={t(
                                                                'notifications.markAsRead',
                                                                'Mark as read'
                                                            )}
                                                        >
                                                            <CheckIcon className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDelete(
                                                                notification.uid
                                                            );
                                                        }}
                                                        className="p-1 hover:bg-gray-200 dark:hover:bg-gray-600 rounded"
                                                        title={t(
                                                            'notifications.delete',
                                                            'Delete'
                                                        )}
                                                    >
                                                        <XMarkIcon className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default NotificationsDropdown;
