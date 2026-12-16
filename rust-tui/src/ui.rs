use crate::app::{
    ActiveTab, AppState, ChatConfigRow, ChatFocus, ConfigFocus, PromptFocus, ResponsesFocus,
    UiLayoutZones, WaterfallSortField, TAB_TITLES,
};
use crate::config::{ExecutionMode, ThemeId};
use crate::diff::{compute_token_diff, DiffOp};
use crate::engine::{resolve_system_prompt, RunStatus, StatusCategory};
use crate::suites::{lookup_persona, PROMPT_SUITES};
use ratatui::{
    layout::{Constraint, Direction, Layout, Rect},
    style::{Color, Modifier, Style},
    symbols,
    text::{Line, Span},
    widgets::{
        Axis, Block, Borders, Cell, Chart, Clear, Dataset, GraphType, List, ListItem, ListState,
        Paragraph, Row, Table, TableState, Tabs, Wrap,
    },
    Frame,
};

struct ThemePalette {
    bg: Color,
    surface: Color,
    text: Color,
    muted: Color,
    accent: Color,
    success: Color,
    warning: Color,
    error: Color,
}

fn palette_for(theme: ThemeId) -> ThemePalette {
    match theme {
        ThemeId::Light => ThemePalette {
            bg: Color::Rgb(248, 250, 252),
            surface: Color::Rgb(255, 255, 255),
            text: Color::Rgb(15, 23, 42),
            muted: Color::Rgb(100, 116, 139),
            accent: Color::Rgb(37, 99, 235),
            success: Color::Rgb(22, 163, 74),
            warning: Color::Rgb(217, 119, 6),
            error: Color::Rgb(220, 38, 38),
        },
        ThemeId::Dark => ThemePalette {
            bg: Color::Rgb(11, 15, 23),
            surface: Color::Rgb(17, 24, 39),
            text: Color::Rgb(241, 245, 249),
            muted: Color::Rgb(148, 163, 184),
            accent: Color::Rgb(59, 130, 246),
            success: Color::Rgb(34, 197, 94),
            warning: Color::Rgb(245, 158, 11),
            error: Color::Rgb(239, 68, 68),
        },
        ThemeId::SepiaLight => ThemePalette {
            bg: Color::Rgb(245, 239, 228),
            surface: Color::Rgb(251, 247, 239),
            text: Color::Rgb(44, 34, 30),
            muted: Color::Rgb(122, 101, 90),
            accent: Color::Rgb(180, 83, 9),
            success: Color::Rgb(21, 128, 61),
            warning: Color::Rgb(180, 83, 9),
            error: Color::Rgb(185, 28, 28),
        },
        ThemeId::SepiaDark => ThemePalette {
            bg: Color::Rgb(23, 19, 16),
            surface: Color::Rgb(33, 27, 23),
            text: Color::Rgb(239, 230, 216),
            muted: Color::Rgb(166, 149, 129),
            accent: Color::Rgb(217, 119, 6),
            success: Color::Rgb(74, 222, 128),
            warning: Color::Rgb(251, 191, 36),
            error: Color::Rgb(248, 113, 113),
        },
        ThemeId::GreenishSepia => ThemePalette {
            bg: Color::Rgb(233, 239, 228),
            surface: Color::Rgb(242, 246, 238),
            text: Color::Rgb(26, 40, 29),
            muted: Color::Rgb(90, 111, 94),
            accent: Color::Rgb(21, 128, 61),
            success: Color::Rgb(21, 128, 61),
            warning: Color::Rgb(161, 98, 7),
            error: Color::Rgb(185, 28, 28),
        },
    }
}

pub fn draw(frame: &mut Frame, app: &mut AppState) {
    app.layout_zones = UiLayoutZones::default();
    let pal = palette_for(app.theme());
    let root_block = Block::default().style(Style::default().bg(pal.bg).fg(pal.text));
    frame.render_widget(root_block, frame.area());

    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(3),
            Constraint::Min(10),
            Constraint::Length(2),
        ])
        .split(frame.area());

    draw_header(frame, app, &pal, chunks[0]);

    match app.active_tab {
        ActiveTab::PromptSuites => draw_prompt_tab(frame, app, &pal, chunks[1]),
        ActiveTab::Responses => draw_responses_tab(frame, app, &pal, chunks[1]),
        ActiveTab::Waterfall => draw_waterfall_tab(frame, app, &pal, chunks[1]),
        ActiveTab::DiffCompare => draw_diff_tab(frame, app, &pal, chunks[1]),
        ActiveTab::CapabilityGraph => draw_graph_tab(frame, app, &pal, chunks[1]),
        ActiveTab::ConfigEditor => draw_config_tab(frame, app, &pal, chunks[1]),
        ActiveTab::Chat => draw_chat_tab(frame, app, &pal, chunks[1]),
    }

    draw_footer(frame, app, &pal, chunks[2]);

    if app.import_dialog_open {
        draw_import_json_dialog(frame, app, &pal);
    }
}

fn draw_header(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    app.layout_zones.header_tabs_area = area;
    let dirty_mark = if app.config_dirty { " *" } else { "" };
    let header_title = format!(
        " BenchForge TUI · {} ({}){} ",
        app.theme().label(),
        app.config_path.display(),
        dirty_mark
    );

    let tabs = Tabs::new(TAB_TITLES.iter().map(|t| Line::from(*t)).collect::<Vec<_>>())
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(header_title)
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        )
        .padding(" ", " ")
        .divider(symbols::line::VERTICAL)
        .select(app.active_tab.index())
        .style(Style::default().fg(pal.muted))
        .highlight_style(
            Style::default()
                .fg(pal.accent)
                .add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
        );
    frame.render_widget(tabs, area);
}

fn draw_footer(frame: &mut Frame, app: &AppState, pal: &ThemePalette, area: Rect) {
    let key_hints = match app.active_tab {
        ActiveTab::PromptSuites if app.editing_prompt => "EDIT MODE: Type prompt · Esc or Click Outside Exit Edit",
        ActiveTab::PromptSuites => "↑/↓/Click Preview · Enter Open 7:Chat · 2xClick Load · i Edit · r Run · t Theme · q Quit",
        ActiveTab::Responses => "↑/↓/Click Target · Enter Open 7:Chat · Shift+↑/↓ / Wheel / PgUp/PgDn Scroll · r Run · R Retry",
        ActiveTab::Waterfall => "Enter 7:Chat · Space/2xClick Open Response · Click Header or o/←/→ Sort · O/v Order · Wheel/↑/↓",
        ActiveTab::ConfigEditor if app.editing_subgroup_name => {
            "SUBGROUP NAME: Type name (or Enter for filter name) · Ctrl+U Clear · Enter Save TOML · Esc Cancel"
        }
        ActiveTab::ConfigEditor if app.config_focus == ConfigFocus::ModelFilter => {
            "FILTER: Type query · Ctrl+G Save Subgroup · Ctrl+D Deselect · Ctrl+A Select · Enter/↓ List · Shift+Tab Next"
        }
        ActiveTab::ConfigEditor if app.config_focus == ConfigFocus::Subgroups => {
            "SUBGROUPS: Enter/2xClick Solo · Space/Click [ ] Toggle · g Save New · Del Delete · Shift+Tab Next"
        }
        _ if app.import_dialog_open => {
            "IMPORT JSON: Type path or filter · ↑/↓/Click Select · Tab Autocomplete · Enter Import · Ctrl+R Rescan · Esc Cancel"
        }
        ActiveTab::ConfigEditor => "Click/Shift+Tab Panes · w Web Search · / Filter · g Save Subgroup · N Random · L Import JSON · s Save",
        ActiveTab::DiffCompare => "a / Click Left Baseline · b / Click Right Candidate · r Run · e Export · L Import · q Quit",
        ActiveTab::Chat if app.chat_filtering_models => {
            "MODEL FILTER: Type model name · Ctrl+U Clear · Enter/↓ Select Model · Esc Clear & Exit"
        }
        ActiveTab::Chat if app.chat_adding_param => {
            "ADD PARAM: Type key=value (e.g. presence_penalty=0.2) · Ctrl+U Clear · Enter Add · Esc Cancel"
        }
        ActiveTab::Chat if app.chat_editing_param => {
            "EDIT PARAM: Type value · Ctrl+U Clear · Enter Apply · Esc Cancel"
        }
        ActiveTab::Chat if app.chat_editing_composer => {
            "COMPOSER: Type message · Shift+Enter Newline · Shift+↑/↓ Scroll · Enter Send · Esc Exit"
        }
        ActiveTab::Chat if matches!(app.chat_focus, ChatFocus::Params | ChatFocus::Inspector) => {
            "7:CHAT PARAMS: / Filter Models · Space/[x] Activate · a/+ Add · Enter Next/Edit · Shift+Enter/←/→ Step · i Type · r Send"
        }
        ActiveTab::Chat => {
            "7:CHAT TRANSCRIPT: / Filter Models · ↑/↓/Shift+↑/↓/Wheel Scroll · Shift+Tab Focus · i Type · r Send · c Reset"
        }
        _ => "Click/1-7 Tabs · Mouse Wheel Scroll · r Run · R Retry · x Abort · s Save Config · e Export · L Import · q Quit",
    };

    let is_busy = app.is_running || app.chat_running;
    let footer = Paragraph::new(vec![
        Line::from(vec![
            Span::styled(
                if app.chat_running {
                    "[CHAT] "
                } else if app.is_running {
                    "[RUNNING] "
                } else {
                    "[READY] "
                },
                Style::default()
                    .fg(if is_busy { pal.warning } else { pal.success })
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(&app.status_message, Style::default().fg(pal.text)),
        ]),
        Line::from(Span::styled(key_hints, Style::default().fg(pal.muted))),
    ]);
    frame.render_widget(footer, area);
}

fn draw_prompt_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(45), Constraint::Percentage(55)])
        .split(area);

    let items: Vec<ListItem> = PROMPT_SUITES
        .iter()
        .enumerate()
        .map(|(idx, s)| {
            let selected = idx == app.selected_suite_idx;
            let style = if selected {
                Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(pal.text)
            };
            ListItem::new(Line::from(vec![
                Span::styled(if selected { "> " } else { "  " }, style),
                Span::styled(format!("[{}] ", s.id), Style::default().fg(pal.muted)),
                Span::styled(format!("{} ", s.title), style),
                Span::styled(format!("({})", s.category), Style::default().fg(pal.muted)),
            ]))
        })
        .collect();

    let suites_focused = app.prompt_focus == PromptFocus::Suites && !app.editing_prompt;
    let suite_list = List::new(items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(" Prompt Test Suites (Systems + Classic + HTML + Internet & Search (5) + Tools/MCP) ")
            .border_style(Style::default().fg(if suites_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut suite_state = ListState::default().with_selected(Some(app.selected_suite_idx));
    frame.render_stateful_widget(suite_list, cols[0], &mut suite_state);
    app.layout_zones.prompt_suites_area = cols[0];
    app.layout_zones.prompt_suites_offset = suite_state.offset();

    let right_panes = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Percentage(50), Constraint::Percentage(50)])
        .split(cols[1]);

    let active_focused = app.editing_prompt || app.prompt_focus == PromptFocus::ActivePrompt;
    let prompt_title = if app.editing_prompt {
        format!(" Active Prompt [EDITING]: {} ", app.run_title)
    } else {
        format!(
            " Active Prompt (i / Click to Edit · g/z: Quick Ping): {} ",
            app.run_title
        )
    };
    let prompt_box = Paragraph::new(app.prompt.as_str())
        .wrap(Wrap { trim: false })
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(prompt_title)
                .border_style(Style::default().fg(if active_focused { pal.accent } else { pal.muted }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(prompt_box, right_panes[0]);
    app.layout_zones.prompt_active_area = right_panes[0];

    let preview_focused = !app.editing_prompt && app.prompt_focus == PromptFocus::Preview;
    let preview_widget = if let Some(selected_item) = PROMPT_SUITES.get(app.selected_suite_idx) {
        let loaded_tag = if app.run_title == selected_item.title && app.prompt == selected_item.prompt {
            "LOADED"
        } else {
            "Enter/Click to Load"
        };
        let preview_title = format!(
            " Suite Preview [{}] · {} · {} ({}) ",
            selected_item.id, selected_item.suite, selected_item.title, loaded_tag
        );
        let preview_lines = vec![
            Line::from(vec![
                Span::styled("Category: ", Style::default().fg(pal.muted)),
                Span::styled(selected_item.category, Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
                Span::styled("   Suite: ", Style::default().fg(pal.muted)),
                Span::styled(selected_item.suite, Style::default().fg(pal.text)),
            ]),
            Line::from(""),
            Line::from(Span::styled(selected_item.prompt, Style::default().fg(pal.text))),
        ];
        Paragraph::new(preview_lines)
            .wrap(Wrap { trim: false })
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .title(preview_title)
                    .border_style(Style::default().fg(if preview_focused { pal.accent } else { pal.muted }))
                    .style(Style::default().bg(pal.surface).fg(pal.text)),
            )
    } else {
        Paragraph::new("Select a suite item to preview its prompt.")
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .title(" Suite Preview ")
                    .border_style(Style::default().fg(if preview_focused { pal.accent } else { pal.muted }))
                    .style(Style::default().bg(pal.surface).fg(pal.text)),
            )
    };
    frame.render_widget(preview_widget, right_panes[1]);
    app.layout_zones.prompt_preview_area = right_panes[1];
}

fn draw_responses_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let results = app.ordered_results();
    if results.is_empty() {
        let empty = Paragraph::new("No active target models. Open tab 6:Config and press Space or click [ ] to enable models.")
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .title(" Responses ")
                    .border_style(Style::default().fg(pal.accent))
                    .style(Style::default().bg(pal.surface).fg(pal.text)),
            );
        frame.render_widget(empty, area);
        app.layout_zones.responses_output_area = area;
        return;
    }

    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(32), Constraint::Percentage(68)])
        .split(area);

    let active_idx = app.selected_result_idx.min(results.len() - 1);
    let list_items: Vec<ListItem> = results
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let sel = i == active_idx;
            let (cat, code_label) = r.classify_status();
            let status_color = match cat {
                StatusCategory::Ok => pal.success,
                StatusCategory::RateLimit | StatusCategory::Quota | StatusCategory::Timeout | StatusCategory::Aborted => pal.warning,
                StatusCategory::Auth | StatusCategory::NotFound | StatusCategory::Server | StatusCategory::Error => pal.error,
                StatusCategory::Pending => match r.status {
                    RunStatus::Streaming | RunStatus::Connecting => pal.accent,
                    _ => pal.muted,
                },
            };
            ListItem::new(Line::from(vec![
                Span::styled(if sel { "> " } else { "  " }, Style::default().fg(pal.accent)),
                Span::styled(
                    format!("{} ", r.model_name),
                    Style::default().fg(pal.text).add_modifier(if sel { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(format!("[{}] {:.1} t/s", code_label, r.tokens_per_sec), Style::default().fg(status_color)),
            ]))
        })
        .collect();

    let targets_focused = app.responses_focus == ResponsesFocus::Targets;
    let model_list = List::new(list_items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(format!(" Targets ({}/{}) ", active_idx + 1, results.len()))
            .border_style(Style::default().fg(if targets_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut targets_state = ListState::default().with_selected(Some(active_idx));
    frame.render_stateful_widget(model_list, cols[0], &mut targets_state);
    app.layout_zones.responses_targets_area = cols[0];
    app.layout_zones.responses_targets_offset = targets_state.offset();

    let active = &results[active_idx];
    let ttfb = active
        .timing
        .ttfb_ms
        .map(|v| format!("{:.0} ms", v))
        .unwrap_or_else(|| "-".to_string());

    let mut content = String::new();
    if let Some(ref err) = active.error {
        content.push_str(&format!("ERROR: {}\n", err));
        if let Some(ref adv) = active.advice {
            content.push_str(&format!("ADVICE: {}\n\n", adv));
        }
    }
    if active.output.is_empty() && active.error.is_none() {
        content.push_str("Press 'r' to execute benchmark across enabled targets.");
    } else {
        content.push_str(&active.output);
    }

    let detail_title = format!(
        " {} ({}) · TTFB {} · {:.1} tok/s · {} out tok · {:.0} ms ",
        active.model_name,
        active.provider_name,
        ttfb,
        active.tokens_per_sec,
        active.completion_tokens,
        active.timing.total_ms
    );

    let output_focused = app.responses_focus == ResponsesFocus::Output;
    let detail = Paragraph::new(content)
        .wrap(Wrap { trim: false })
        .scroll((app.output_scroll, 0))
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(detail_title)
                .border_style(Style::default().fg(if output_focused { pal.accent } else { pal.muted }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(detail, cols[1]);
    app.layout_zones.responses_output_area = cols[1];
}

fn header_with_sort(label: &str, active: bool, desc: bool) -> String {
    if active {
        format!("{} {}", label, if desc { "▼" } else { "▲" })
    } else {
        label.to_string()
    }
}

fn draw_waterfall_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let results = app.sorted_waterfall_results();
    let max_ms = results
        .iter()
        .map(|r| r.timing.total_ms)
        .fold(1.0_f64, f64::max);

    let active_row = if results.is_empty() {
        None
    } else {
        Some(app.waterfall_selected_idx.min(results.len() - 1))
    };

    let mut ok_count = 0usize;
    let mut rate_limit_count = 0usize;
    let mut err_count = 0usize;
    for r in &results {
        let (cat, _) = r.classify_status();
        match cat {
            StatusCategory::Ok => ok_count += 1,
            StatusCategory::RateLimit => {
                rate_limit_count += 1;
                err_count += 1;
            }
            StatusCategory::Quota
            | StatusCategory::Auth
            | StatusCategory::NotFound
            | StatusCategory::Timeout
            | StatusCategory::Server
            | StatusCategory::Error => err_count += 1,
            _ => {}
        }
    }

    let rows: Vec<Row> = results
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let sel = active_row == Some(i);
            let ttfb = r
                .timing
                .ttfb_ms
                .map(|v| format!("{:.1} ms", v))
                .unwrap_or_else(|| "-".to_string());
            let bar_len = ((r.timing.total_ms / max_ms) * 16.0).round() as usize;
            let bar = "#".repeat(bar_len.max(1));
            let (cat, code_label) = r.classify_status();
            let code_style = match cat {
                StatusCategory::Ok => Style::default().fg(pal.success).add_modifier(Modifier::BOLD),
                StatusCategory::RateLimit | StatusCategory::Quota | StatusCategory::Timeout | StatusCategory::Aborted => {
                    Style::default().fg(pal.warning).add_modifier(Modifier::BOLD)
                }
                StatusCategory::Auth | StatusCategory::NotFound | StatusCategory::Server | StatusCategory::Error => {
                    Style::default().fg(pal.error).add_modifier(Modifier::BOLD)
                }
                StatusCategory::Pending => Style::default().fg(pal.muted),
            };
            let row = Row::new(vec![
                Cell::from(r.model_name.clone()),
                Cell::from(r.status.label()),
                Cell::from(Span::styled(code_label, code_style)),
                Cell::from(format!("{:.1} ms", r.timing.queue_ms)),
                Cell::from(format!("{:.1} ms", r.timing.request_ms)),
                Cell::from(ttfb),
                Cell::from(format!("{:.1} ms", r.timing.download_ms)),
                Cell::from(format!("{:.1} ms", r.timing.total_ms)),
                Cell::from(format!("{:.1} t/s", r.tokens_per_sec)),
                Cell::from(bar),
            ]);
            if sel {
                row.style(Style::default().fg(pal.accent).add_modifier(Modifier::BOLD))
            } else {
                row
            }
        })
        .collect();

    let dir_label = if app.waterfall_desc { "▼ Desc" } else { "▲ Asc" };
    let title = format!(
        " Waterfall [OK:{} · 429:{} · Err:{} | Sort: {} {} · o/←/→: Field · O/v: Order] ",
        ok_count,
        rate_limit_count,
        err_count,
        app.waterfall_sort.label(),
        dir_label
    );

    let table = Table::new(
        rows,
        [
            Constraint::Length(20),
            Constraint::Length(9),
            Constraint::Length(13),
            Constraint::Length(9),
            Constraint::Length(9),
            Constraint::Length(9),
            Constraint::Length(10),
            Constraint::Length(10),
            Constraint::Length(9),
            Constraint::Min(16),
        ],
    )
    .header(
        Row::new(vec![
            header_with_sort("Model", app.waterfall_sort == WaterfallSortField::Model, app.waterfall_desc),
            header_with_sort("Status", app.waterfall_sort == WaterfallSortField::Status, app.waterfall_desc),
            header_with_sort("Code / Err", app.waterfall_sort == WaterfallSortField::Code, app.waterfall_desc),
            header_with_sort("Queue", app.waterfall_sort == WaterfallSortField::Queue, app.waterfall_desc),
            header_with_sort("Request", app.waterfall_sort == WaterfallSortField::Request, app.waterfall_desc),
            header_with_sort("TTFB", app.waterfall_sort == WaterfallSortField::Ttfb, app.waterfall_desc),
            header_with_sort("Download", app.waterfall_sort == WaterfallSortField::Download, app.waterfall_desc),
            header_with_sort("Total", app.waterfall_sort == WaterfallSortField::Total, app.waterfall_desc),
            header_with_sort("Speed", app.waterfall_sort == WaterfallSortField::Speed, app.waterfall_desc),
            "Timeline".to_string(),
        ])
        .style(Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
    )
    .block(
        Block::default()
            .borders(Borders::ALL)
            .title(title)
            .border_style(Style::default().fg(pal.accent))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );

    let mut table_state = TableState::default().with_selected(active_row);
    frame.render_stateful_widget(table, area, &mut table_state);
    app.layout_zones.waterfall_table_area = area;
    app.layout_zones.waterfall_offset = table_state.offset();
}

fn draw_diff_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let results = app.ordered_results();
    if results.len() < 2 {
        let p = Paragraph::new("Run at least two models to inspect token-level diffs (press 'a'/'b' or click left/right to select).")
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .title(" Diff Compare ")
                    .border_style(Style::default().fg(pal.accent))
                    .style(Style::default().bg(pal.surface).fg(pal.text)),
            );
        frame.render_widget(p, area);
        app.layout_zones.diff_area = area;
        return;
    }

    let left = &results[app.diff_left_idx.min(results.len() - 1)];
    let right = &results[app.diff_right_idx.min(results.len() - 1)];
    let (segments, stats) = compute_token_diff(&left.output, &right.output);

    let spans: Vec<Span> = segments
        .into_iter()
        .map(|seg| match seg.op {
            DiffOp::Equal => Span::styled(seg.text, Style::default().fg(pal.text)),
            DiffOp::Insert => Span::styled(
                seg.text,
                Style::default().fg(pal.success).add_modifier(Modifier::BOLD),
            ),
            DiffOp::Delete => Span::styled(
                seg.text,
                Style::default()
                    .fg(pal.error)
                    .add_modifier(Modifier::CROSSED_OUT),
            ),
        })
        .collect();

    let side_tag = if app.diff_focus_side == 0 {
        "Focus: A Left"
    } else {
        "Focus: B Right"
    };
    let title = format!(
        " Diff: {} (A) vs {} (B) · {} · Similarity {}% · +{} / -{} tokens ",
        left.model_name,
        right.model_name,
        side_tag,
        stats.similarity_pct,
        stats.insertions,
        stats.deletions
    );

    let diff_view = Paragraph::new(Line::from(spans))
        .wrap(Wrap { trim: false })
        .scroll((app.diff_scroll, 0))
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(title)
                .border_style(Style::default().fg(pal.accent))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(diff_view, area);
    app.layout_zones.diff_area = area;
}

fn draw_graph_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let results = app.ordered_results();
    let completed: Vec<&crate::engine::ModelRunResult> = results
        .iter()
        .filter(|r| r.status == RunStatus::Completed || r.completion_tokens > 0)
        .collect();
    let points: Vec<(f64, f64)> = completed
        .iter()
        .map(|r| (r.timing.ttfb_ms.unwrap_or(r.timing.total_ms), r.tokens_per_sec))
        .collect();

    let max_x = points.iter().map(|p| p.0).fold(100.0_f64, f64::max) * 1.15;
    let max_y = points.iter().map(|p| p.1).fold(20.0_f64, f64::max) * 1.2;

    let selected_point: Vec<(f64, f64)> = if !completed.is_empty() {
        let idx = app.graph_selected_idx.min(completed.len() - 1);
        vec![points[idx]]
    } else {
        Vec::new()
    };

    let mut datasets = vec![Dataset::default()
        .name("Models (TTFB ms vs Speed tok/s)")
        .marker(symbols::Marker::Dot)
        .graph_type(GraphType::Scatter)
        .style(Style::default().fg(pal.accent))
        .data(&points)];
    if !selected_point.is_empty() {
        datasets.push(
            Dataset::default()
                .name("Selected Point")
                .marker(symbols::Marker::Block)
                .graph_type(GraphType::Scatter)
                .style(Style::default().fg(pal.warning).add_modifier(Modifier::BOLD))
                .data(&selected_point),
        );
    }

    let graph_title = if !completed.is_empty() {
        let idx = app.graph_selected_idx.min(completed.len() - 1);
        let sel = completed[idx];
        let ttfb = sel.timing.ttfb_ms.unwrap_or(sel.timing.total_ms);
        format!(
            " XY Capability Scatter Plot · Selected [{}/{}]: {} ({:.0}ms, {:.1} t/s) · Click/Scroll Cycle ",
            idx + 1,
            completed.len(),
            sel.model_name,
            ttfb,
            sel.tokens_per_sec
        )
    } else {
        " XY Capability Scatter Plot (TTFB ms vs Throughput tok/s · Click to Select) ".to_string()
    };

    let chart = Chart::new(datasets)
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(graph_title)
                .border_style(Style::default().fg(if app.graph_focused { pal.accent } else { pal.muted }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        )
        .x_axis(
            Axis::default()
                .title("TTFB Latency (ms)")
                .style(Style::default().fg(pal.muted))
                .bounds([0.0, max_x])
                .labels(vec![
                    Span::raw("0"),
                    Span::raw(format!("{:.0}", max_x / 2.0)),
                    Span::raw(format!("{:.0}", max_x)),
                ]),
        )
        .y_axis(
            Axis::default()
                .title("Speed (tok/s)")
                .style(Style::default().fg(pal.muted))
                .bounds([0.0, max_y])
                .labels(vec![
                    Span::raw("0"),
                    Span::raw(format!("{:.0}", max_y / 2.0)),
                    Span::raw(format!("{:.0}", max_y)),
                ]),
        );

    frame.render_widget(chart, area);
    app.layout_zones.graph_area = area;
}

fn draw_config_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(48), Constraint::Percentage(52)])
        .split(area);

    // Left: Execution, System Prompt & Providers Summary
    let mode_label = match app.config.execution.mode {
        ExecutionMode::Parallel => "Parallel",
        ExecutionMode::Sequential => "Sequential",
    };
    let persona_label = app
        .config
        .system_prompt
        .persona
        .as_deref()
        .map(|id| match lookup_persona(id) {
            Some(p) => format!("{} [{}]", p.name, p.category),
            None => id.to_string(),
        })
        .unwrap_or_else(|| "custom/none".to_string());

    let mut lines = vec![
        Line::from(Span::styled(
            format!("Config File: {}", app.config_path.display()),
            Style::default().fg(pal.accent).add_modifier(Modifier::BOLD),
        )),
        Line::from(""),
        Line::from(format!(
            "Execution Mode [m]: {}   Threads [+/-]: {}/100",
            mode_label, app.config.execution.concurrency
        )),
        Line::from(format!(
            "Timeout [[/]]: {}s        SSE Stream [v]: {}",
            app.config.execution.timeout_sec, app.config.execution.stream
        )),
        Line::from(format!(
            "Temperature: {:.2}        Max Tokens: {}",
            app.config.execution.temperature, app.config.execution.max_tokens
        )),
        Line::from(format!(
            "System Prompt [p]: {}   Persona [P]: {}",
            app.config.system_prompt.enabled, persona_label
        )),
        Line::from(format!(
            "Theme [t]: {}           Web Search [w]: {}",
            app.theme().label(),
            app.config.execution.web_search.label()
        )),
        Line::from(format!(
            "Endpoint [E]: {}   Files: {} active",
            app.config.execution.endpoint_type.label(),
            app.config.matching_endpoint_files().len()
        )),
        Line::from(format!(
            "Random Sort [N]: {}        Import JSON [L]",
            app.config.execution.randomize_order
        )),
        Line::from(Span::styled(
            "Configured Providers & Key Status:",
            Style::default().fg(pal.accent).add_modifier(Modifier::BOLD),
        )),
    ];

    for p in &app.config.providers {
        let model_preview = if p.models.len() > 6 {
            format!(
                "{}, ... (+{} more)",
                p.models[..6].join(", "),
                p.models.len() - 6
            )
        } else {
            p.models.join(", ")
        };
        lines.push(Line::from(format!(
            "  • {} ({}) -> {} [{}]",
            p.name,
            p.base_url,
            p.key_status_label(),
            model_preview
        )));
    }

    lines.push(Line::from(""));
    lines.push(Line::from(Span::styled(
        format!(
            "Supabase Sync: {} (auto_sync={})",
            if app.config.supabase.url.is_empty() {
                "unconfigured"
            } else {
                &app.config.supabase.url
            },
            app.config.supabase.auto_sync
        ),
        Style::default().fg(pal.muted),
    )));

    lines.push(Line::from(""));
    let mask_tag = if app.curl_mask_secrets {
        "Keys: Masked [K]"
    } else {
        "Keys: Revealed [K]"
    };
    lines.push(Line::from(Span::styled(
        format!("Live cURL Preview ({}):", mask_tag),
        Style::default().fg(pal.accent).add_modifier(Modifier::BOLD),
    )));
    for curl_line in app.current_curl_preview(false).lines() {
        lines.push(Line::from(Span::styled(
            format!("  {}", curl_line),
            Style::default().fg(pal.text),
        )));
    }

    let settings_focused = app.config_focus == ConfigFocus::Settings;
    let settings_panel = Paragraph::new(lines)
        .wrap(Wrap { trim: false })
        .scroll((app.config_settings_scroll, 0))
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(" Execution & Provider Configuration (Click / Wheel: Scroll) ")
                .border_style(Style::default().fg(if settings_focused { pal.accent } else { pal.muted }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(settings_panel, cols[0]);
    app.layout_zones.config_settings_area = cols[0];

    // Right: Split vertically into Target Providers, Filter Models, Target Models, & Saved Subgroups
    let right_panes = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Percentage(26),
            Constraint::Length(3),
            Constraint::Min(7),
            Constraint::Percentage(24),
        ])
        .split(cols[1]);

    let providers_focused = app.config_focus == ConfigFocus::Providers;
    let provider_items: Vec<ListItem> = app
        .config
        .providers
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let sel = providers_focused && i == app.selected_provider_idx;
            let (enabled, total) = app.config.provider_target_counts(&p.id);
            let mark = if total > 0 && enabled == total {
                "[x]"
            } else if enabled > 0 {
                "[~]"
            } else {
                "[ ]"
            };
            let is_refreshing = app.refreshing_providers.contains(&p.id);
            let style = if sel {
                Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)
            } else if enabled > 0 {
                Style::default().fg(pal.text)
            } else {
                Style::default().fg(pal.muted)
            };
            let mut spans = vec![
                Span::styled(if sel { "> " } else { "  " }, style),
                Span::styled(format!("{} {} ", mark, p.name), style),
                Span::styled(
                    format!("({}/{})", enabled, total),
                    Style::default().fg(pal.muted),
                ),
            ];
            if is_refreshing {
                spans.push(Span::styled(
                    " [refreshing...]",
                    Style::default().fg(pal.warning),
                ));
            }
            ListItem::new(Line::from(spans))
        })
        .collect();

    let providers_list = List::new(provider_items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(" Target Providers (Space: Toggle All · d: Refresh · D: All · Shift+Tab: Next) ")
            .border_style(Style::default().fg(if providers_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut providers_state = ListState::default().with_selected(if providers_focused {
        Some(app.selected_provider_idx)
    } else {
        None
    });
    frame.render_stateful_widget(providers_list, right_panes[0], &mut providers_state);
    app.layout_zones.config_providers_area = right_panes[0];
    app.layout_zones.config_providers_offset = providers_state.offset();

    let filter_focused = app.config_focus == ConfigFocus::ModelFilter || app.adding_model;
    let scope_badge = if app.model_scope_selected_provider {
        app.config
            .providers
            .get(app.selected_provider_idx)
            .map(|p| p.name.as_str())
            .unwrap_or("Prov")
    } else {
        "All Prov"
    };
    let status_badge = app.model_status_filter.label();
    let filter_display = if app.adding_model {
        Line::from(vec![
            Span::styled("+ Add Model IDs > ", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
            Span::styled(app.add_model_input.as_str(), Style::default().fg(pal.text)),
            Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
        ])
    } else if filter_focused {
        Line::from(vec![
            Span::styled(
                format!("[{} | {}] / ", status_badge, scope_badge),
                Style::default().fg(pal.accent).add_modifier(Modifier::BOLD),
            ),
            Span::styled(app.model_filter.as_str(), Style::default().fg(pal.text)),
            Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
        ])
    } else if app.model_filter.is_empty() {
        Line::from(vec![
            Span::styled(
                format!("[{} | {}] ", status_badge, scope_badge),
                Style::default().fg(pal.accent),
            ),
            Span::styled(
                "Type '/' multi-term filter · F: Status · O: Prov Scope · A: +Add Model",
                Style::default().fg(pal.muted),
            ),
        ])
    } else {
        Line::from(vec![
            Span::styled(
                format!("[{} | {}] / ", status_badge, scope_badge),
                Style::default().fg(pal.accent),
            ),
            Span::styled(app.model_filter.as_str(), Style::default().fg(pal.text)),
        ])
    };
    let filter_title = if app.adding_model {
        let pname = app
            .config
            .providers
            .get(app.selected_provider_idx)
            .map(|p| p.name.as_str())
            .unwrap_or("Provider");
        format!(" Add Model ID(s) to {} (comma-sep · Enter: Add · Esc: Cancel) ", pname)
    } else {
        " Model Catalog Filter (/: Search · F: Status · O: Prov Scope · A: +Add) ".to_string()
    };
    let filter_box = Paragraph::new(filter_display).block(
        Block::default()
            .borders(Borders::ALL)
            .title(filter_title)
            .border_style(Style::default().fg(if filter_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    frame.render_widget(filter_box, right_panes[1]);
    app.layout_zones.config_filter_area = right_panes[1];

    let models_focused = app.config_focus == ConfigFocus::Models;
    let filtered_indices = app.filtered_target_indices();
    let total_targets = app.config.targets.len();
    let target_items: Vec<ListItem> = if filtered_indices.is_empty() {
        vec![ListItem::new(Line::from(Span::styled(
            "  No models match current filter (Esc clears query, F changes status, O changes scope).",
            Style::default().fg(pal.muted),
        )))]
    } else {
        filtered_indices
            .iter()
            .enumerate()
            .filter_map(|(vis_idx, &actual_idx)| {
                app.config.targets.get(actual_idx).map(|t| {
                    let sel = models_focused && vis_idx == app.selected_config_idx;
                    let mark = if t.enabled { "[x]" } else { "[ ]" };
                    let style = if sel {
                        Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)
                    } else if t.enabled {
                        Style::default().fg(pal.text)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    ListItem::new(Line::from(vec![
                        Span::styled(if sel { "> " } else { "  " }, style),
                        Span::styled(format!("{} {} ", mark, t.model), style),
                        Span::styled(format!("@ {}", t.provider_id), Style::default().fg(pal.muted)),
                    ]))
                })
            })
            .collect()
    };

    let models_title = if app.model_filter.trim().is_empty() {
        format!(
            " Target Models ({}/{} shown · Space: Toggle · a: Select · u: Deselect · PgUp/Dn · g: Subgroup) ",
            filtered_indices.len(),
            total_targets
        )
    } else {
        format!(
            " Target Models ({}/{} matching \"{}\" · a: Select · u: Deselect · g: Subgroup) ",
            filtered_indices.len(),
            total_targets,
            app.model_filter.trim()
        )
    };
    let targets_list = List::new(target_items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(models_title)
            .border_style(Style::default().fg(if models_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut targets_state = ListState::default().with_selected(if models_focused && !filtered_indices.is_empty() {
        Some(app.selected_config_idx.min(filtered_indices.len() - 1))
    } else {
        None
    });
    frame.render_stateful_widget(targets_list, right_panes[2], &mut targets_state);
    app.layout_zones.config_models_area = right_panes[2];
    app.layout_zones.config_models_offset = targets_state.offset();

    let subgroups_focused = app.config_focus == ConfigFocus::Subgroups || app.editing_subgroup_name;
    if app.editing_subgroup_name {
        let candidate_count = app.subgroup_candidate_ids().len();
        let filter_label = if app.model_filter.trim().is_empty() {
            "<all>"
        } else {
            app.model_filter.trim()
        };
        let prompt_lines = vec![
            Line::from(vec![
                Span::styled("Filter: ", Style::default().fg(pal.muted)),
                Span::styled(filter_label, Style::default().fg(pal.text)),
                Span::styled(
                    format!("   Selected models: {}", candidate_count),
                    Style::default().fg(pal.accent),
                ),
            ]),
            Line::from(vec![
                Span::styled("Name > ", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
                Span::styled(app.subgroup_name_input.as_str(), Style::default().fg(pal.text)),
                Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
            ]),
        ];
        let save_box = Paragraph::new(prompt_lines).block(
            Block::default()
                .borders(Borders::ALL)
                .title(" Save Filter + Selection as Subgroup (Enter: Save TOML · Esc: Cancel) ")
                .border_style(Style::default().fg(pal.accent))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
        frame.render_widget(save_box, right_panes[3]);
        app.layout_zones.config_subgroups_area = right_panes[3];
    } else {
        let subgroup_items: Vec<ListItem> = if app.config.subgroups.is_empty() {
            vec![ListItem::new(Line::from(Span::styled(
                "  No saved subgroups yet (filter/select models and press 'g' or Ctrl+G).",
                Style::default().fg(pal.muted),
            )))]
        } else {
            app.config
                .subgroups
                .iter()
                .enumerate()
                .map(|(i, sg)| {
                    let sel = subgroups_focused && i == app.selected_subgroup_idx;
                    let (enabled, total) = app.config.subgroup_target_counts(&sg.id);
                    let mark = if total > 0 && enabled == total {
                        "[x]"
                    } else if enabled > 0 {
                        "[~]"
                    } else {
                        "[ ]"
                    };
                    let style = if sel {
                        Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)
                    } else if enabled > 0 {
                        Style::default().fg(pal.text)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    let mut spans = vec![
                        Span::styled(if sel { "> " } else { "  " }, style),
                        Span::styled(format!("{} {} ", mark, sg.name), style),
                        Span::styled(format!("({}/{})", enabled, total), Style::default().fg(pal.muted)),
                    ];
                    if !sg.filter.is_empty() {
                        spans.push(Span::styled(
                            format!(" [filter: \"{}\"]", sg.filter),
                            Style::default().fg(pal.muted),
                        ));
                    }
                    ListItem::new(Line::from(spans))
                })
                .collect()
        };

        let subgroups_list = List::new(subgroup_items).block(
            Block::default()
                .borders(Borders::ALL)
                .title(" Saved Subgroups (Enter: Solo · Space/Click [ ]: Toggle · g: Save New · Del: Remove) ")
                .border_style(Style::default().fg(if subgroups_focused { pal.accent } else { pal.muted }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
        let mut subgroups_state = ListState::default().with_selected(
            if subgroups_focused && !app.config.subgroups.is_empty() {
                Some(
                    app.selected_subgroup_idx
                        .min(app.config.subgroups.len() - 1),
                )
            } else {
                None
            },
        );
        frame.render_stateful_widget(subgroups_list, right_panes[3], &mut subgroups_state);
        app.layout_zones.config_subgroups_area = right_panes[3];
        app.layout_zones.config_subgroups_offset = subgroups_state.offset();
    }
}

fn draw_chat_tab(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(42), Constraint::Percentage(58)])
        .split(area);

    // Left: Model Filter Box + All Editable Send Parameters from Config (scrollable) + Inline Param Inspector/Editor
    let left_panes = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(3),
            Constraint::Min(8),
            Constraint::Length(5),
        ])
        .split(cols[0]);

    let filtered_models = app.filtered_chat_target_indices();
    let total_models = app.config.targets.len();
    let filter_line = if app.chat_filtering_models {
        Line::from(vec![
            Span::styled("/ ", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
            Span::styled(app.chat_model_filter.as_str(), Style::default().fg(pal.text)),
            Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
        ])
    } else if app.chat_model_filter.is_empty() {
        Line::from(Span::styled(
            "Click or press '/' to filter models by name...",
            Style::default().fg(pal.muted),
        ))
    } else {
        Line::from(vec![
            Span::styled("/ ", Style::default().fg(pal.accent)),
            Span::styled(app.chat_model_filter.as_str(), Style::default().fg(pal.text)),
        ])
    };
    let filter_title = if app.chat_model_filter.trim().is_empty() {
        format!(" Model Filter ({} models) ", total_models)
    } else {
        format!(
            " Model Filter ({}/{} matching) ",
            filtered_models.len(),
            total_models
        )
    };
    let chat_filter_box = Paragraph::new(filter_line).block(
        Block::default()
            .borders(Borders::ALL)
            .title(filter_title)
            .border_style(Style::default().fg(if app.chat_filtering_models {
                pal.accent
            } else {
                pal.muted
            }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    frame.render_widget(chat_filter_box, left_panes[0]);
    app.layout_zones.chat_filter_area = left_panes[0];

    let params_focused = !app.chat_filtering_models
        && (app.chat_focus == ChatFocus::Params
            || app.chat_editing_param
            || app.chat_adding_param);
    let rows = app.chat_config_rows();
    let total_params = rows.len();
    let sel_idx = app
        .chat_selected_param_idx
        .min(total_params.saturating_sub(1));
    let selected_row = rows[sel_idx];

    let param_items: Vec<ListItem> = rows
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let sel = i == sel_idx;
            match row {
                ChatConfigRow::Builtin(field) => {
                    let act_opt = app.is_chat_field_activated(*field);
                    let checkbox = match act_opt {
                        Some(true) => "[x] ",
                        Some(false) => "[ ] ",
                        None => "    ",
                    };
                    let inactive = act_opt == Some(false);
                    let val = if inactive {
                        format!("{} (off)", app.chat_param_display_value(*field))
                    } else {
                        app.chat_param_display_value(*field)
                    };
                    let label_style = if sel {
                        Style::default()
                            .fg(pal.accent)
                            .add_modifier(Modifier::BOLD)
                    } else if inactive {
                        Style::default().fg(pal.muted)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    let check_style = match act_opt {
                        Some(true) => Style::default().fg(pal.success).add_modifier(Modifier::BOLD),
                        Some(false) => Style::default().fg(pal.muted),
                        None => Style::default().fg(pal.muted),
                    };
                    let value_style = if sel {
                        Style::default()
                            .fg(if inactive { pal.muted } else { pal.text })
                            .add_modifier(Modifier::BOLD)
                    } else if inactive {
                        Style::default().fg(pal.muted)
                    } else {
                        Style::default().fg(pal.text)
                    };
                    ListItem::new(Line::from(vec![
                        Span::styled(if sel { "> " } else { "  " }, label_style),
                        Span::styled(checkbox, check_style),
                        Span::styled(format!("{}: ", field.label()), label_style),
                        Span::styled(val, value_style),
                    ]))
                }
                ChatConfigRow::Custom(ci) => {
                    let p = &app.config.execution.extra_params[*ci];
                    let checkbox = if p.enabled { "[x] " } else { "[ ] " };
                    let val = if p.enabled {
                        p.value.clone()
                    } else {
                        format!("{} (off)", p.value)
                    };
                    let check_style = if p.enabled {
                        Style::default().fg(pal.success).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    let key_style = if sel {
                        Style::default()
                            .fg(pal.accent)
                            .add_modifier(Modifier::BOLD)
                    } else if p.enabled {
                        Style::default().fg(pal.warning)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    let val_style = if p.enabled {
                        Style::default().fg(pal.text)
                    } else {
                        Style::default().fg(pal.muted)
                    };
                    ListItem::new(Line::from(vec![
                        Span::styled(if sel { "> " } else { "  " }, key_style),
                        Span::styled(checkbox, check_style),
                        Span::styled(format!("{}: ", p.key), key_style),
                        Span::styled(val, val_style),
                    ]))
                }
                ChatConfigRow::AddParam => {
                    let style = if sel {
                        Style::default()
                            .fg(pal.accent)
                            .add_modifier(Modifier::BOLD | Modifier::UNDERLINED)
                    } else {
                        Style::default()
                            .fg(pal.accent)
                            .add_modifier(Modifier::BOLD)
                    };
                    ListItem::new(Line::from(vec![
                        Span::styled(if sel { "> " } else { "  " }, style),
                        Span::styled("[ + Add Param ] (press 'a', '+' or Enter)", style),
                    ]))
                }
            }
        })
        .collect();

    let params_title = format!(
        " Editable Send Config ({}/{} · Space: [x] Activate · a/+: +Add Param) ",
        sel_idx + 1,
        total_params
    );
    let params_list = List::new(param_items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(params_title)
            .border_style(Style::default().fg(if params_focused { pal.accent } else { pal.muted }))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut params_state = ListState::default().with_selected(Some(sel_idx));
    frame.render_stateful_widget(params_list, left_panes[1], &mut params_state);
    app.layout_zones.chat_params_area = left_panes[1];
    app.layout_zones.chat_params_offset = params_state.offset();

    let inspector_lines = if app.chat_adding_param {
        vec![
            Line::from(vec![
                Span::styled(
                    "New Param (key=value) > ",
                    Style::default()
                        .fg(pal.accent)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(app.chat_param_input.as_str(), Style::default().fg(pal.text)),
                Span::styled(
                    "_",
                    Style::default()
                        .fg(pal.accent)
                        .add_modifier(Modifier::BOLD),
                ),
            ]),
            Line::from(Span::styled(
                "Examples: presence_penalty=0.2 · stop=[\"END\"] · top_k=40",
                Style::default().fg(pal.muted),
            )),
        ]
    } else if app.chat_editing_param {
        let edit_label = match selected_row {
            ChatConfigRow::Builtin(f) => f.label().to_string(),
            ChatConfigRow::Custom(ci) => app
                .config
                .execution
                .extra_params
                .get(ci)
                .map(|p| p.key.clone())
                .unwrap_or_else(|| "Custom Param".to_string()),
            ChatConfigRow::AddParam => "+ Add Param".to_string(),
        };
        let edit_hint = match selected_row {
            ChatConfigRow::Builtin(f) => f.hint(),
            ChatConfigRow::Custom(_) => "Edit key=value or raw value, Enter apply, Esc cancel",
            ChatConfigRow::AddParam => "Enter key=value to append custom JSON body param",
        };
        vec![
            Line::from(vec![
                Span::styled(
                    format!("{} > ", edit_label),
                    Style::default()
                        .fg(pal.accent)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(app.chat_param_input.as_str(), Style::default().fg(pal.text)),
                Span::styled(
                    "_",
                    Style::default()
                        .fg(pal.accent)
                        .add_modifier(Modifier::BOLD),
                ),
            ]),
            Line::from(Span::styled(edit_hint, Style::default().fg(pal.muted))),
        ]
    } else {
        match selected_row {
            ChatConfigRow::Builtin(field) => {
                let status_tag = match app.is_chat_field_activated(field) {
                    Some(true) => " [ACTIVE]",
                    Some(false) => " [INACTIVE - OMITTED]",
                    None => "",
                };
                vec![
                    Line::from(vec![
                        Span::styled(
                            format!("{}{}: ", field.label(), status_tag),
                            Style::default()
                                .fg(pal.accent)
                                .add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            app.chat_param_display_value(field),
                            Style::default().fg(pal.text),
                        ),
                    ]),
                    Line::from(Span::styled(
                        format!("{} (Space toggles [x]/[ ] · a/+ adds param)", field.hint()),
                        Style::default().fg(pal.muted),
                    )),
                ]
            }
            ChatConfigRow::Custom(ci) => {
                if let Some(p) = app.config.execution.extra_params.get(ci) {
                    vec![
                        Line::from(vec![
                            Span::styled(
                                format!(
                                    "{} {}: ",
                                    if p.enabled { "[ACTIVE]" } else { "[INACTIVE]" },
                                    p.key
                                ),
                                Style::default()
                                    .fg(pal.accent)
                                    .add_modifier(Modifier::BOLD),
                            ),
                            Span::styled(p.value.as_str(), Style::default().fg(pal.text)),
                        ]),
                        Line::from(Span::styled(
                            "Space/[x] toggle · Enter/e edit key=value · Del remove · a/+ add new",
                            Style::default().fg(pal.muted),
                        )),
                    ]
                } else {
                    vec![Line::from(Span::styled(
                        "Custom parameter slot",
                        Style::default().fg(pal.muted),
                    ))]
                }
            }
            ChatConfigRow::AddParam => vec![
                Line::from(Span::styled(
                    "+ Add Param (JSON body field)",
                    Style::default()
                        .fg(pal.accent)
                        .add_modifier(Modifier::BOLD),
                )),
                Line::from(Span::styled(
                    "Press Enter, Space, a, or + to add key=value (numbers, booleans, JSON arrays/objects)",
                    Style::default().fg(pal.muted),
                )),
            ],
        }
    };
    let inspector_title = if app.chat_adding_param {
        " Adding Custom Param (Enter: Add · Esc: Cancel) ".to_string()
    } else if app.chat_editing_param {
        " Editing Parameter (Enter: Apply · Esc: Cancel) ".to_string()
    } else {
        " Parameter Detail & Activation (Space: [x] · a/+: +Add Param) ".to_string()
    };
    let inspector_focused = app.chat_focus == ChatFocus::Inspector
        || app.chat_editing_param
        || app.chat_adding_param;
    let inspector = Paragraph::new(inspector_lines)
        .wrap(Wrap { trim: false })
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(inspector_title)
                .border_style(Style::default().fg(if inspector_focused {
                    pal.accent
                } else {
                    pal.muted
                }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(inspector, left_panes[2]);
    app.layout_zones.chat_inspector_area = left_panes[2];

    // Right: Scrollable Chat Transcript + Optional Live cURL Preview + Composer
    let right_panes = Layout::default()
        .direction(Direction::Vertical)
        .constraints(if app.chat_show_curl {
            vec![Constraint::Min(6), Constraint::Length(7), Constraint::Length(5)]
        } else {
            vec![Constraint::Min(8), Constraint::Length(5)]
        })
        .split(cols[1]);

    let target_opt = app.active_chat_target().cloned();
    let provider_name = target_opt
        .as_ref()
        .and_then(|t| app.config.find_provider(&t.provider_id))
        .map(|p| p.name.clone())
        .unwrap_or_else(|| "none".to_string());
    let model_label = target_opt
        .as_ref()
        .map(|t| t.model.clone())
        .unwrap_or_else(|| "<no target>".to_string());

    let mut transcript_lines: Vec<Line> = Vec::new();
    if let Some(ref target) = target_opt {
        if let Some(sys_text) = resolve_system_prompt(target, &app.config) {
            transcript_lines.push(Line::from(Span::styled(
                "[SYSTEM]",
                Style::default()
                    .fg(pal.warning)
                    .add_modifier(Modifier::BOLD),
            )));
            for line in sys_text.lines() {
                transcript_lines.push(Line::from(Span::styled(
                    line.to_string(),
                    Style::default().fg(pal.muted),
                )));
            }
            transcript_lines.push(Line::from(""));
        }
    }

    if app.chat_messages.is_empty() {
        transcript_lines.push(Line::from(Span::styled(
            "No chat messages yet. Press Enter from 1:Prompt, 2:Responses, or 3:Waterfall, or press 'i' below to compose a message.",
            Style::default().fg(pal.muted),
        )));
    } else {
        for (idx, msg) in app.chat_messages.iter().enumerate() {
            let is_user = msg.role.eq_ignore_ascii_case("user");
            let is_assistant = msg.role.eq_ignore_ascii_case("assistant");
            let is_last_with_err = idx + 1 == app.chat_messages.len()
                && app
                    .chat_last_result
                    .as_ref()
                    .and_then(|r| r.error.as_ref())
                    .is_some();
            let role_header = if is_user {
                "[USER]".to_string()
            } else if is_assistant {
                match msg
                    .model_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    Some(m) => format!("[ASSISTANT · {}]", m),
                    None => "[ASSISTANT]".to_string(),
                }
            } else {
                format!("[{}]", msg.role.to_uppercase())
            };
            let role_style = if is_user {
                Style::default()
                    .fg(pal.accent)
                    .add_modifier(Modifier::BOLD)
            } else if is_last_with_err {
                Style::default()
                    .fg(pal.error)
                    .add_modifier(Modifier::BOLD)
            } else if is_assistant {
                Style::default()
                    .fg(pal.success)
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::default()
                    .fg(pal.warning)
                    .add_modifier(Modifier::BOLD)
            };

            transcript_lines.push(Line::from(Span::styled(role_header, role_style)));
            if msg.content.is_empty() {
                transcript_lines.push(Line::from(Span::styled(
                    "...",
                    Style::default().fg(pal.muted),
                )));
            } else {
                for raw_line in msg.content.lines() {
                    transcript_lines.push(Line::from(Span::styled(
                        raw_line.to_string(),
                        Style::default().fg(pal.text),
                    )));
                }
            }
            transcript_lines.push(Line::from(""));
        }
    }

    let metrics_suffix = if let Some(ref res) = app.chat_last_result {
        let (_, code_label) = res.classify_status();
        let ttfb = res
            .timing
            .ttfb_ms
            .map(|v| format!("{:.0}ms", v))
            .unwrap_or_else(|| "-".to_string());
        format!(
            " [{}] · TTFB {} · {:.1} t/s · {:.0}ms",
            code_label, ttfb, res.tokens_per_sec, res.timing.total_ms
        )
    } else {
        String::new()
    };
    let streaming_tag = if app.chat_running { " [STREAMING]" } else { "" };
    let transcript_title = format!(
        " Chat · {} ({}){}{} · ↑/↓ Scroll ",
        model_label, provider_name, metrics_suffix, streaming_tag
    );

    let messages_focused = app.chat_focus == ChatFocus::Messages;
    let transcript = Paragraph::new(transcript_lines)
        .wrap(Wrap { trim: false })
        .scroll((app.chat_scroll, 0))
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(transcript_title)
                .border_style(Style::default().fg(if messages_focused {
                    pal.accent
                } else {
                    pal.muted
                }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(transcript, right_panes[0]);
    app.layout_zones.chat_messages_area = right_panes[0];

    let composer_rect = if app.chat_show_curl {
        let curl_text = app.current_curl_preview(true);
        let curl_lines: Vec<Line> = curl_text
            .lines()
            .map(|l| Line::from(Span::styled(l.to_string(), Style::default().fg(pal.text))))
            .collect();
        let curl_title = format!(
            " Live cURL Preview (U: Hide · K: {} · Click: Toggle Keys) ",
            if app.curl_mask_secrets {
                "Keys Masked"
            } else {
                "Keys Shown"
            }
        );
        let curl_box = Paragraph::new(curl_lines)
            .wrap(Wrap { trim: false })
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .title(curl_title)
                    .border_style(Style::default().fg(pal.muted))
                    .style(Style::default().bg(pal.surface).fg(pal.text)),
            );
        frame.render_widget(curl_box, right_panes[1]);
        app.layout_zones.chat_curl_area = right_panes[1];
        right_panes[2]
    } else {
        app.layout_zones.chat_curl_area = Rect::default();
        right_panes[1]
    };

    let composer_focused = app.chat_focus == ChatFocus::Composer || app.chat_editing_composer;
    let composer_title = if app.chat_editing_composer {
        " Composer [TYPING] (Enter: Send · Shift+Enter: Newline · Esc: Exit) "
    } else if app.chat_show_curl {
        " Composer (i / Click to Type · r: Send · U: Hide cURL · c: Reset) "
    } else {
        " Composer (i / Click to Type · r: Send · U: Show cURL · c: Reset) "
    };
    let composer_line = if app.chat_editing_composer {
        Line::from(vec![
            Span::styled(app.chat_input.as_str(), Style::default().fg(pal.text)),
            Span::styled(
                "_",
                Style::default()
                    .fg(pal.accent)
                    .add_modifier(Modifier::BOLD),
            ),
        ])
    } else if app.chat_input.is_empty() {
        Line::from(Span::styled(
            "Press 'i' (or click) to type a reply, or press 'r' to send/resend with edited Send Config...",
            Style::default().fg(pal.muted),
        ))
    } else {
        Line::from(Span::styled(
            app.chat_input.as_str(),
            Style::default().fg(pal.text),
        ))
    };
    let composer = Paragraph::new(composer_line)
        .wrap(Wrap { trim: false })
        .block(
            Block::default()
                .borders(Borders::ALL)
                .title(composer_title)
                .border_style(Style::default().fg(if composer_focused {
                    pal.accent
                } else {
                    pal.muted
                }))
                .style(Style::default().bg(pal.surface).fg(pal.text)),
        );
    frame.render_widget(composer, composer_rect);
    app.layout_zones.chat_composer_area = composer_rect;
}

fn draw_import_json_dialog(frame: &mut Frame, app: &mut AppState, pal: &ThemePalette) {
    let full = frame.area();
    let width = ((full.width as usize * 76) / 100)
        .max(46)
        .min(full.width.saturating_sub(2) as usize) as u16;
    let height = ((full.height as usize * 68) / 100)
        .max(14)
        .min(full.height.saturating_sub(2) as usize) as u16;
    let x = full.x + (full.width.saturating_sub(width)) / 2;
    let y = full.y + (full.height.saturating_sub(height)) / 2;
    let modal = Rect::new(x, y, width, height);

    frame.render_widget(Clear, modal);
    let outer = Block::default()
        .borders(Borders::ALL)
        .title(" Import Benchmark Results JSON (Enter: Import · Tab: Fill · Esc: Cancel) ")
        .border_style(Style::default().fg(pal.accent).add_modifier(Modifier::BOLD))
        .style(Style::default().bg(pal.surface).fg(pal.text));
    let inner = outer.inner(modal);
    frame.render_widget(outer, modal);
    app.layout_zones.import_dialog_area = modal;

    let has_err = app.import_dialog_error.is_some();
    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints(if has_err {
            vec![
                Constraint::Length(3),
                Constraint::Length(2),
                Constraint::Min(4),
                Constraint::Length(1),
            ]
        } else {
            vec![
                Constraint::Length(3),
                Constraint::Length(0),
                Constraint::Min(4),
                Constraint::Length(1),
            ]
        })
        .split(inner);

    let input_line = if app.import_dialog_input.is_empty() {
        Line::from(vec![
            Span::styled("Path / Filter > ", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
            Span::styled(
                "Type file path (e.g. ./exports/run.json) or filter...",
                Style::default().fg(pal.muted),
            ),
            Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
        ])
    } else {
        Line::from(vec![
            Span::styled("Path / Filter > ", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
            Span::styled(app.import_dialog_input.as_str(), Style::default().fg(pal.text)),
            Span::styled("_", Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)),
        ])
    };
    let input_box = Paragraph::new(input_line).block(
        Block::default()
            .borders(Borders::ALL)
            .title(" File Path or Filter ")
            .border_style(Style::default().fg(pal.accent))
            .style(Style::default().bg(pal.bg).fg(pal.text)),
    );
    frame.render_widget(input_box, chunks[0]);

    if let Some(ref err_msg) = app.import_dialog_error {
        let err_para = Paragraph::new(Span::styled(
            err_msg.as_str(),
            Style::default().fg(pal.error).add_modifier(Modifier::BOLD),
        ))
        .wrap(Wrap { trim: true });
        frame.render_widget(err_para, chunks[1]);
    }

    let filtered = app.filtered_import_files();
    let sel_idx = if filtered.is_empty() {
        0
    } else {
        app.import_dialog_selected_idx.min(filtered.len() - 1)
    };
    let items: Vec<ListItem> = if filtered.is_empty() {
        vec![ListItem::new(Line::from(Span::styled(
            "  No matching .json files found. Enter any file path above or press Ctrl+R to rescan.",
            Style::default().fg(pal.muted),
        )))]
    } else {
        filtered
            .iter()
            .enumerate()
            .map(|(i, path)| {
                let sel = i == sel_idx;
                let size_str = std::fs::metadata(path)
                    .map(|m| {
                        let kb = (m.len() as f64) / 1024.0;
                        if kb >= 1.0 {
                            format!("{:.1} KB", kb)
                        } else {
                            format!("{} B", m.len())
                        }
                    })
                    .unwrap_or_else(|_| "-".to_string());
                let style = if sel {
                    Style::default().fg(pal.accent).add_modifier(Modifier::BOLD)
                } else {
                    Style::default().fg(pal.text)
                };
                ListItem::new(Line::from(vec![
                    Span::styled(if sel { "> " } else { "  " }, style),
                    Span::styled(path.to_string_lossy().to_string(), style),
                    Span::styled(format!("  ({})", size_str), Style::default().fg(pal.muted)),
                ]))
            })
            .collect()
    };

    let list_title = format!(
        " Discovered JSON Files ({}) · Click/Double-Click or Enter ",
        filtered.len()
    );
    let list = List::new(items).block(
        Block::default()
            .borders(Borders::ALL)
            .title(list_title)
            .border_style(Style::default().fg(pal.muted))
            .style(Style::default().bg(pal.surface).fg(pal.text)),
    );
    let mut state = ListState::default().with_selected(if filtered.is_empty() {
        None
    } else {
        Some(sel_idx)
    });
    frame.render_stateful_widget(list, chunks[2], &mut state);
    app.layout_zones.import_dialog_list_area = chunks[2];
    app.layout_zones.import_dialog_list_offset = state.offset();

    let hint = Paragraph::new(Span::styled(
        "Supports Web { \"run\": ... }, Rust benchmark-*.json, and history.json · Esc/Click outside closes",
        Style::default().fg(pal.muted),
    ));
    frame.render_widget(hint, chunks[3]);
}


