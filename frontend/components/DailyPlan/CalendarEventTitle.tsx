import React from 'react';
import { CalendarEvent } from '../../utils/calendarFeedsService';

interface CalendarEventTitleProps {
    event: Pick<CalendarEvent, 'title' | 'link'>;
    className?: string;
}

// An event title that opens the event's meeting or calendar link in a new
// tab when the feed gives one.
const CalendarEventTitle: React.FC<CalendarEventTitleProps> = ({
    event,
    className = '',
}) => {
    if (!event.link || !/^https?:\/\//i.test(event.link)) {
        return <span className={className}>{event.title}</span>;
    }
    return (
        <a
            href={event.link}
            target="_blank"
            rel="noopener noreferrer"
            className={`${className} hover:underline`}
            data-testid="calendar-event-link"
        >
            {event.title}
        </a>
    );
};

export default CalendarEventTitle;
