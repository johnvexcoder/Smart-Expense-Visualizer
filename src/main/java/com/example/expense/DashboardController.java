package com.example.expense;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Dashboard Controller
 * 
 * Handles routing for the expense visualizer dashboard.
 * All interactive functionality is handled client-side with JavaScript and localStorage.
 */
@Controller
public class DashboardController {

    /**
     * Serve the main dashboard page
     */
    @GetMapping("/")
    public String index() {
        return "index";
    }

    /**
     * Health check endpoint (optional, for API calls if needed)
     */
    @GetMapping("/health")
    public String health() {
        return "redirect:/";
    }
}
