document.documentElement.classList.add("js");

const tabs = [...document.querySelectorAll('[role="tab"]')];
function select(tab, focus) {
	for (const t of tabs) {
		const on = t === tab;
		t.setAttribute("aria-selected", on);
		t.tabIndex = on ? 0 : -1;
		document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
	}
	if (focus) tab.focus();
}
const setHash = (tab) => {
	try { history.replaceState(null, "", `#${tab.dataset.hash}`); } catch {}
};
tabs.forEach((tab, i) => {
	tab.addEventListener("click", () => {
		select(tab);
		setHash(tab);
	});
	tab.addEventListener("keydown", (e) => {
		const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
		if (next === undefined) return;
		e.preventDefault();
		const t = tabs[(next + tabs.length) % tabs.length];
		select(t, true);
		setHash(t);
	});
});
const fromHash = () => select(tabs.find((t) => `#${t.dataset.hash}` === location.hash) ?? tabs[0]);
addEventListener("hashchange", fromHash);
fromHash();

for (const fig of document.querySelectorAll(".trend")) {
	const d = JSON.parse(fig.dataset.series);
	const svg = fig.querySelector("svg");
	const [cross, dot, tip] = [svg.querySelector(".crosshair"), svg.querySelector(".hover-dot"), fig.querySelector(".tooltip")];
	const valid = d.x.flatMap((x, i) => (x === null ? [] : [i]));
	const fmt = (v) => (v === null ? "no data" : d.cls ? v.toFixed(2) : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`);
	let current = valid.at(-1);
	const visible = (on) => [cross, dot].forEach((el) => el.setAttribute("visibility", on ? "visible" : "hidden"));
	function show(i) {
		current = i;
		cross.setAttribute("x1", d.x[i]);
		cross.setAttribute("x2", d.x[i]);
		dot.setAttribute("cx", d.x[i]);
		dot.setAttribute("cy", d.y[i]);
		visible(true);
		const value = document.createElement("b");
		value.textContent = `${d.label} ${fmt(d.values[i])}`;
		tip.replaceChildren(value, `Week ending ${d.dates[i]}`);
		tip.hidden = false;
		const w = fig.clientWidth;
		const px = (d.x[i] / svg.viewBox.baseVal.width) * w;
		tip.style.left = `${Math.min(Math.max(0, px - tip.offsetWidth / 2), w - tip.offsetWidth)}px`;
	}
	function hide() {
		visible(false);
		tip.hidden = true;
	}
	svg.addEventListener("pointermove", (e) => {
		const x = ((e.clientX - svg.getBoundingClientRect().left) / svg.clientWidth) * svg.viewBox.baseVal.width;
		show(valid.reduce((best, i) => (Math.abs(d.x[i] - x) < Math.abs(d.x[best] - x) ? i : best), valid[0]));
	});
	svg.addEventListener("pointerleave", hide);
	fig.addEventListener("focus", () => show(current));
	fig.addEventListener("blur", hide);
	fig.addEventListener("keydown", (e) => {
		const k = valid.indexOf(current);
		if (e.key === "ArrowLeft" && k > 0) show(valid[k - 1]);
		else if (e.key === "ArrowRight" && k < valid.length - 1) show(valid[k + 1]);
		else return;
		e.preventDefault();
	});
}
