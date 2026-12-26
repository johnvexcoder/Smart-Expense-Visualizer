package com.example.expense;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Smart Expense Visualizer - Main Spring Boot Application
 * 
 * An interactive dashboard for tracking expenses with Chart.js visualization.
 * All data is persisted using browser localStorage.
 */
@SpringBootApplication
public class ExpenseVisualizerApplication {
    public static void main(String[] args) {
        SpringApplication.run(ExpenseVisualizerApplication.class, args);
    }
}
