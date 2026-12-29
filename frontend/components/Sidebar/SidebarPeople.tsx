import React, { useEffect, useMemo } from 'react';
import { Location } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    UserGroupIcon,
    ChevronRightIcon,
    PlusIcon,
} from '@heroicons/react/24/outline';
import { Person } from '../../entities/Person';
import { useStore } from '../../store/useStore';
import { useCan } from '../../hooks/useCan';
import { useSidebarSectionExpanded } from '../../hooks/useSidebarSectionExpanded';

interface SidebarPeopleProps {
    handleNavClick: (path: string, title: string, icon: JSX.Element) => void;
    location: Location;
    openPersonModal: (person: Person | null) => void;
}

const getPersonPath = (person: Person) => `/person/${person.uid}`;

const SidebarPeople: React.FC<SidebarPeopleProps> = ({
    handleNavClick,
    location,
    openPersonModal,
}) => {
    const { t } = useTranslation();
    const canCreatePeople = useCan('create_people');
    const [isExpanded, setIsExpanded] = useSidebarSectionExpanded('people');

    const people = useStore((state) => state.peopleStore.people);
    const hasLoaded = useStore((state) => state.peopleStore.hasLoaded);
    const loadPeople = useStore((state) => state.peopleStore.loadPeople);

    useEffect(() => {
        if (!hasLoaded) {
            loadPeople();
        }
    }, [hasLoaded, loadPeople]);

    const sortedPeople = useMemo(
        () => [...people].sort((a, b) => a.name.localeCompare(b.name)),
        [people]
    );

    useEffect(() => {
        if (sortedPeople.some((person) => getPersonPath(person) === location.pathname)) {
            setIsExpanded(true);
        }
    }, [location.pathname, sortedPeople.length]);

    const isPeoplePageActive =
        location.pathname === '/people' || location.pathname.startsWith('/person/');

    const isActive = (path: string) => location.pathname === path;

    const itemClass = (path: string) =>
        `group flex justify-between items-center rounded-[8px] pl-[30px] pr-[10px] py-[4px] max-sm:min-h-[44px] text-[13.5px] max-sm:text-[16px] cursor-pointer text-gray-500 dark:text-[oklch(82%_0.006_95)] hover:bg-gray-100 dark:hover:bg-[oklch(24%_0.015_var(--tt-nav-hue))] ${
            isActive(path) ? 'bg-gray-100 dark:bg-[oklch(24%_0.015_var(--tt-nav-hue))]' : ''
        }`;

    const navigate = (person: Person) =>
        handleNavClick(
            getPersonPath(person),
            person.name,
            <UserGroupIcon className="h-4 w-4 mr-2" />
        );

    return (
        <ul className="flex flex-col">
            <li
                className={`group flex justify-between items-center px-[10px] py-[4px] max-sm:min-h-[44px] rounded-md cursor-pointer hover:bg-gray-100 dark:hover:bg-white/5 ${
                    isPeoplePageActive ? 'bg-gray-100 dark:bg-white/5' : ''
                }`}
                onClick={() => {
                    if (sortedPeople.length > 0) setIsExpanded((v) => !v);
                }}
            >
                <span
                    className={`flex items-center gap-[6px] text-[10.5px] max-sm:text-[13px] tracking-[0.01em] font-semibold uppercase cursor-pointer hover:text-black dark:hover:text-white ${
                        isPeoplePageActive
                            ? 'text-black dark:text-white'
                            : 'text-gray-400 dark:text-[oklch(58%_0.006_95)]'
                    }`}
                    onClick={(e) => {
                        e.stopPropagation();
                        handleNavClick(
                            '/people',
                            t('sidebar.people', 'People'),
                            <UserGroupIcon className="h-4 w-4 mr-2" />
                        );
                    }}
                >
                    <UserGroupIcon className="h-[14px] w-[14px]" />
                    {t('sidebar.people', 'People')}
                </span>
                <div className="flex items-center gap-1">
                    {canCreatePeople && (
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                openPersonModal(null);
                            }}
                            className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity text-gray-400 dark:text-gray-500 hover:text-black dark:hover:text-white focus:outline-none"
                            aria-label={t('people.addPerson', 'Add Person')}
                            title={t('people.addPerson', 'Add Person')}
                        >
                            <PlusIcon className="h-3.5 w-3.5" />
                        </button>
                    )}
                    {sortedPeople.length > 0 && (
                        <>
                            <span className="text-[10.5px] max-sm:text-[13px] text-gray-400 dark:text-gray-500 tabular-nums">
                                {sortedPeople.length}
                            </span>
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setIsExpanded((v) => !v);
                                }}
                                aria-expanded={isExpanded}
                                className="p-2 -m-2 text-gray-400 dark:text-gray-500 hover:text-black dark:hover:text-white focus:outline-none"
                            >
                                <ChevronRightIcon
                                    className="h-3 w-3 transition-transform duration-150"
                                    style={{ transform: isExpanded ? 'rotate(90deg)' : 'none' }}
                                />
                            </button>
                        </>
                    )}
                </div>
            </li>

            {isExpanded && (
                <li className="p-0 list-none">
                    <div className="max-h-[168px] max-sm:max-h-[336px] overflow-y-auto flex flex-col gap-0.5 mb-1.5">
                        {sortedPeople.map((person) => (
                            <div
                                key={person.uid}
                                className={itemClass(getPersonPath(person))}
                                onClick={() => navigate(person)}
                            >
                                <span className="truncate min-w-0">
                                    {person.name}
                                </span>
                            </div>
                        ))}
                    </div>
                </li>
            )}
        </ul>
    );
};

export default SidebarPeople;
