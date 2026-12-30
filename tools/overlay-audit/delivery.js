// Mirrors CareerTimeline timeline-delivery and overlay-audit/priority scheduling.
// Queues contain only projected values. No callback re-reads a camera matrix.
export function delivery(strategy, controls, paint, {
    request = requestAnimationFrame, cancel = cancelAnimationFrame, skip = () => {},
} = {}) {
    if (!/^(sync|priority|delay-[123])$/.test(strategy)) throw Error("Unknown strategy");
    const delay = strategy.startsWith("delay") ? Number(strategy.at(-1)) : 0;
    let high = -1, ticket, layout, latest;
    const queue = [];
    function reset(reason = "reset") {
        if (ticket) cancel(ticket.id);
        ticket = latest = null;
        for (const { frame } of queue.splice(0)) skip(frame, reason);
    }
    function schedule() {
        if (ticket) return;
        const active = ticket = {};
        active.id = request(() => {
            if (ticket !== active) return;
            ticket = null;
            if (strategy === "priority") {
                if (latest?.version === high) paint(latest);
                return;
            }
            for (const entry of queue) entry.remaining--;
            while (queue[0]?.remaining === 0) controls(queue.shift().frame, true);
            if (queue.length) schedule();
        });
    }
    function push(frame) {
        if (frame.version <= high) return;
        if (frame.layout !== layout) reset("layout");
        layout = frame.layout;
        high = frame.version;
        if (delay) {
            queue.push({ frame, remaining: delay });
            schedule();
        } else if (strategy === "priority") {
            latest = frame;
            controls(frame, false);
            schedule();
        } else controls(frame, true);
    }
    return { push, reset, idle: () => !ticket && !queue.length };
}
