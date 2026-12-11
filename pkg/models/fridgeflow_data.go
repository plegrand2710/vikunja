// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package models

import (
	"time"

	"xorm.io/xorm"
)

// FridgeflowData holds a shared JSON blob for the FridgeFlow meal planner.
// Each data_type row is shared across all users (household-level data).
type FridgeflowData struct {
	// The data type key: "recipes", "inventory", "weekplans" or "constraints".
	DataType string `xorm:"varchar(50) not null pk" json:"dataType"`

	// The full JSON payload.
	JSONData string `xorm:"text not null" json:"data"`

	// Last update timestamp.
	Updated time.Time `xorm:"updated not null" json:"updated"`

	// ID of the user who last updated this data.
	UpdatedByID int64 `xorm:"bigint not null" json:"updatedById"`
}

func (FridgeflowData) TableName() string {
	return "fridgeflow_data"
}

// validFridgeflowTypes lists the allowed data_type values.
var validFridgeflowTypes = map[string]bool{
	"recipes":     true,
	"inventory":   true,
	"weekplans":   true,
	"constraints": true,
}

// IsValidFridgeflowType returns true if the given type is allowed.
func IsValidFridgeflowType(t string) bool {
	return validFridgeflowTypes[t]
}

// GetFridgeflowData returns the stored JSON for the given data type.
// Returns an empty string (not an error) if no row exists yet.
func GetFridgeflowData(s *xorm.Session, dataType string) (*FridgeflowData, error) {
	fd := &FridgeflowData{}
	exists, err := s.Where("data_type = ?", dataType).Get(fd)
	if err != nil {
		return nil, err
	}
	if !exists {
		return &FridgeflowData{DataType: dataType, JSONData: ""}, nil
	}
	return fd, nil
}

// UpsertFridgeflowData inserts or replaces the JSON blob for the given data type.
func UpsertFridgeflowData(s *xorm.Session, dataType, jsonData string, updatedByID int64) (*FridgeflowData, error) {
	fd := &FridgeflowData{
		DataType:    dataType,
		JSONData:    jsonData,
		UpdatedByID: updatedByID,
	}

	// Try update first; insert if no row existed.
	count, err := s.Where("data_type = ?", dataType).Update(fd)
	if err != nil {
		return nil, err
	}
	if count == 0 {
		_, err = s.Insert(fd)
		if err != nil {
			return nil, err
		}
	}

	return fd, nil
}
