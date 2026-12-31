/**
 * The top of the page: the classes, the folders and the files of an example. Choosing a class or a
 * file shows it in the three of them.
 */
export function linkViews(top: HTMLElement): void {
  const all = <T extends Element>(selector: string): T[] => [...top.querySelectorAll<T>(selector)];
  const diagram = top.querySelector("svg")!;
  const boxes = all<SVGGElement>("svg .node");
  const arrows = all<SVGGElement>("svg .edge");
  const files = all<HTMLButtonElement>(".tree button");
  const texts = all<HTMLElement>("pre[data-path]");
  const words = all<HTMLElement>("[data-about]");

  const show = (type: string, path?: string): void => {
    // `Node` has no file of its own: every file is one.
    const text =
      texts.find(({ dataset }) => (path ? dataset.path === path : dataset.class === type)) ??
      texts[0]!;
    const shown = text.dataset.path!;
    top.dataset.class = type;
    for (const box of boxes) box.setAttribute("aria-pressed", String(box.dataset.id === type));
    const inherits = type === "Node" ? "id_Node_" : `id_Node_${type}_`;
    for (const arrow of arrows)
      arrow.classList.toggle("is-active", arrow.dataset.id!.startsWith(inherits));
    for (const file of files)
      file.setAttribute("aria-pressed", String(file.dataset.path === shown));
    for (const other of texts) other.hidden = other !== text;
    for (const about of words) about.hidden = about.dataset.about !== type;
    top.querySelector("#path")!.textContent = shown;
    // On a narrow screen, the diagram is wider than its place.
    const [box, place] = [
      boxes.find(({ dataset }) => dataset.id === type)!,
      diagram.parentElement!,
    ];
    const { left, right } = box.getBoundingClientRect();
    const sides = place.getBoundingClientRect();
    if (left < sides.left || right > sides.right)
      place.scrollBy({ left: (left + right - sides.left - sides.right) / 2 });
  };

  for (const box of boxes) {
    const { id } = box.dataset;
    box.setAttribute("role", "button");
    box.setAttribute("tabindex", "0");
    box.setAttribute("aria-label", `Class ${id}`);
    box.addEventListener("click", () => show(id!));
    box.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      show(id!);
    });
  }
  for (const file of files)
    file.addEventListener("click", () => show(file.dataset.class!, file.dataset.path));

  // Its boxes can be chosen: it is not a mere picture any more.
  diagram.setAttribute("role", "group");
  show("Author");
}
